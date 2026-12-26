//! A game through the whole host: the helper process, a real core, the pads and the sound. Ignored
//! unless fceumm is where cores go (`native/fetch-runtime.sh retro`):
//!
//! ```text
//! cargo test -p latch-host-retro --test game -- --ignored
//! ```
//!
//! The game is made here: a 24 KB NES ROM, hand-assembled, whose screen is red, green while A is
//! held, with a 440 Hz square tone.

use latch_core::host::{EmulatorHost, EmulatorSurface};
use latch_host_retro::{HelperCommand, Retro};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn rom() -> Vec<u8> {
    const ORG: u16 = 0xC000;
    let mut c: Vec<u8> = Vec::new();
    let reset = ORG;
    c.extend([0x78, 0xD8, 0xA2, 0x40, 0x8E, 0x17, 0x40, 0xA2, 0xFF, 0x9A, 0xE8]);
    c.extend([0x8E, 0x00, 0x20, 0x8E, 0x01, 0x20, 0x8E, 0x10, 0x40]);
    for _ in 0..2 {
        c.extend([0x2C, 0x02, 0x20, 0x10, 0xFB]); // wait for vblank
    }
    // Pulse 1: 440 Hz, half duty, volume 15.
    for (v, reg) in [(0x01, 0x15), (0xBF, 0x00), (0x08, 0x01), (0xFD, 0x02), (0x00, 0x03)] {
        c.extend([0xA9, v, 0x8D, reg, 0x40]);
    }
    let main = ORG + c.len() as u16;
    c.extend([0xA9, 0x01, 0x8D, 0x16, 0x40, 0xA9, 0x00, 0x8D, 0x16, 0x40]); // strobe pad 1
    c.extend([0xAD, 0x16, 0x40, 0x29, 0x01, 0xA8]); // Y = A held
    c.extend([0x2C, 0x02, 0x20, 0x10, 0xFB]);
    c.extend([0xA9, 0x3F, 0x8D, 0x06, 0x20, 0xA9, 0x00, 0x8D, 0x06, 0x20]); // PPU $3F00
    let colors_at = c.len() + 1;
    c.extend([0xB9, 0, 0, 0x8D, 0x07, 0x20]); // LDA colors,Y; STA $2007
    c.extend([0xA9, 0x00, 0x8D, 0x05, 0x20, 0x8D, 0x05, 0x20, 0xA9, 0x0A, 0x8D, 0x01, 0x20]);
    c.extend([0x4C, main as u8, (main >> 8) as u8]);
    let colors = ORG + c.len() as u16;
    c.extend([0x16, 0x2A]);
    let nmi = ORG + c.len() as u16;
    c.push(0x40);
    c[colors_at] = colors as u8;
    c[colors_at + 1] = (colors >> 8) as u8;
    let mut prg = vec![0u8; 16384];
    prg[..c.len()].copy_from_slice(&c);
    for (at, v) in [(0x3FFA, nmi), (0x3FFC, reset), (0x3FFE, nmi)] {
        prg[at] = v as u8;
        prg[at + 1] = (v >> 8) as u8;
    }
    let mut out = b"NES\x1a\x01\x01".to_vec();
    out.extend([0u8; 10]);
    out.extend(prg);
    out.extend(vec![0u8; 8192]);
    out
}

fn until<T>(within: Duration, mut f: impl FnMut() -> Option<T>) -> Option<T> {
    let end = Instant::now() + within;
    while Instant::now() < end {
        if let Some(v) = f() {
            return Some(v);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    None
}

/// Red (`$16`) has more red than green; green (`$2A`) the other way.
fn reddish(px: &[u8]) -> bool {
    i32::from(px[0]) > i32::from(px[1]) + 40
}

#[test]
#[ignore = "needs fceumm in runtime/retro/<platform>/"]
fn a_game_draws_hears_its_pad_and_plays_its_sound() {
    let helper = HelperCommand { program: env!("CARGO_BIN_EXE_latch-retro").into(), args: Vec::new() };
    let mut retro = Retro::new(helper);
    let surface = EmulatorSurface { core: "auto".into(), rom: Some(("test.nes".into(), Arc::new(rom()))), volume: 1.0 };
    retro.register("emu", surface);
    assert_eq!(retro.state("emu").map(|e| (e.core, e.ready)), Some(("nes".into(), false)));
    retro.call("emu", "start");
    until(Duration::from_secs(5), || retro.state("emu").filter(|e| e.ready)).expect("the game runs");
    let sound = retro.sound("emu", 48000.0).expect("its sound");

    let middle = |f: &latch_core::host::Frame| {
        let i = ((f.height / 2 * f.width + f.width / 2) * 4) as usize;
        f.rgba[i..i + 4].to_vec()
    };
    let red = until(Duration::from_secs(3), || retro.picture("emu").map(|f| middle(&f)).filter(|p| reddish(p)));
    assert!(red.is_some(), "a red screen");
    assert_eq!(retro.size("emu"), (256, 240));

    // A (EmulatorJS's index 8) held: green.
    retro.input("emu", 0, 8, 1.0);
    let green = until(Duration::from_secs(3), || retro.picture("emu").map(|f| middle(&f)).filter(|p| !reddish(p)));
    assert!(green.is_some(), "a green screen while A is held");
    retro.input("emu", 0, 8, 0.0);
    assert!(
        until(Duration::from_secs(3), || retro.picture("emu").map(|f| middle(&f)).filter(|p| reddish(p))).is_some()
    );

    // About half a second of its sound: a square wave near 440 Hz (counted by its rising edges).
    let mut left = Vec::new();
    let end = Instant::now() + Duration::from_secs(3);
    while left.len() < 24000 && Instant::now() < end {
        if let Ok((_, b)) = sound.blocks.recv_timeout(Duration::from_millis(200)) {
            left.extend(b.iter().step_by(2).copied());
        }
    }
    assert!(left.len() >= 24000, "{} samples", left.len());
    let tail = &left[4800..24000];
    let mean = tail.iter().sum::<f32>() / tail.len() as f32;
    let rises = tail.windows(2).filter(|w| w[0] <= mean && w[1] > mean).count();
    let hz = rises as f64 / (tail.len() as f64 / 48000.0);
    assert!((400.0..480.0).contains(&hz), "{hz:.0} Hz");

    retro.call("emu", "stop");
    assert_eq!(retro.state("emu").map(|e| e.ready), Some(false));
    retro.teardown("emu", true);
    assert!(retro.state("emu").is_none());
}
