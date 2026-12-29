//! The helper on its own, for this crate's tests (`latch run` is its own helper: `latch __retro`).

fn main() {
    let args: Vec<std::path::PathBuf> = std::env::args_os().skip(1).map(Into::into).collect();
    let [core, rom] = args.as_slice() else {
        eprintln!("usage: latch-retro <core> <rom>");
        std::process::exit(2);
    };
    std::process::exit(latch_host_retro::helper::main(core, rom));
}
