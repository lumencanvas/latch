//! LATCH's icon in `latch.exe`, which an exported show is a copy of.

use std::{env, fs, path::Path};

const ICON: &str = "../../../public/icon.ico";

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed={ICON}");
    if env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|env| env == "msvc") {
        let res = Path::new(&env::var("OUT_DIR").expect("cargo sets it")).join("icon.res");
        fs::write(&res, resources(&fs::read(ICON).expect("LATCH's icon"))).expect("OUT_DIR can be written to");
        println!("cargo:rustc-link-arg-bins={}", res.display());
    }
}

/// An `.ico` as the resources a Windows program's icon is kept in, in the file its linker takes
/// (a `.res`): each picture, and a group naming them.
fn resources(ico: &[u8]) -> Vec<u8> {
    const PICTURE: u16 = 3;
    const GROUP: u16 = 14;
    let u16_at = |at: usize| u16::from_le_bytes([ico[at], ico[at + 1]]);
    let u32_at = |at: usize| u32::from_le_bytes([ico[at], ico[at + 1], ico[at + 2], ico[at + 3]]) as usize;
    let mut file = resource(0, 0, &[]);
    let mut group = ico[..6].to_vec();
    for n in 0..u16_at(4) {
        let entry = 6 + 16 * usize::from(n);
        let (size, at) = (u32_at(entry + 8), u32_at(entry + 12));
        file.extend(resource(PICTURE, n + 1, &ico[at..at + size]));
        // As in the `.ico`, with the picture's number for where it is.
        group.extend(&ico[entry..entry + 12]);
        group.extend((n + 1).to_le_bytes());
    }
    file.extend(resource(GROUP, 1, &group));
    file
}

/// RESOURCEHEADER and its data, both to a multiple of four bytes. The first in a file is empty.
fn resource(kind: u16, name: u16, data: &[u8]) -> Vec<u8> {
    const HEADER: u32 = 32;
    const ENGLISH: u16 = 0x409;
    let language = if kind == 0 { 0 } else { ENGLISH };
    let mut out = Vec::new();
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(HEADER.to_le_bytes());
    for number in [kind, name] {
        out.extend([0xffff, number].map(u16::to_le_bytes).concat());
    }
    out.extend(0u32.to_le_bytes()); // data version
    out.extend(0u16.to_le_bytes()); // memory flags, unused since 16-bit Windows
    out.extend(language.to_le_bytes());
    out.extend([0; 8]); // version, characteristics
    out.extend(data);
    out.resize(out.len().next_multiple_of(4), 0);
    out
}
