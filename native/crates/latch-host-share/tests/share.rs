//! A picture there and back between two programs: this one, and itself started again as the one that
//! shares. (No test harness: macOS announces servers on the main thread.)

#[cfg(any(target_os = "macos", windows))]
fn main() {
    use latch_host_share::{Receiver, Sender, Source, pump, sources};
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    /// Two rows: red, green / blue, see-through white.
    const SMALL: [u8; 16] = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128];

    if std::env::args().any(|a| a == "--share") {
        let mut sender = Sender::new("zz test").expect("a server");
        let (mut n, mut input) = (0_u32, std::io::stdin());
        let (gone, end) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut byte = [0];
            // The first byte makes the picture bigger; the end of the input ends it.
            while input.read(&mut byte).is_ok_and(|n| n > 0) {
                let _ = gone.send(false);
            }
            let _ = gone.send(true);
        });
        let mut big = false;
        loop {
            pump();
            match end.try_recv() {
                Ok(true) => return,
                Ok(false) => big = true,
                Err(_) => {}
            }
            n += 1;
            if big {
                sender.send(1920, 1080, &vec![(n % 250) as u8; 1920 * 1080 * 4], false).unwrap();
            } else {
                sender.send(2, 2, &SMALL, false).unwrap();
            }
            std::thread::sleep(Duration::from_millis(4));
        }
    }

    fn until<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
        let start = Instant::now();
        loop {
            pump();
            if let Some(v) = f() {
                return v;
            }
            assert!(start.elapsed() < Duration::from_secs(10), "waited in vain for {what}");
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    // (a server from before anyone asked is found too)
    let mut other =
        Command::new(std::env::current_exe().unwrap()).arg("--share").stdin(Stdio::piped()).spawn().unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let mine = |s: &Source| s.name == "zz test";
    let source = until("the server", || sources().into_iter().find(mine));
    assert!(!source.ours && !source.app.is_empty(), "{source:?}");

    let mut receiver = Receiver::open(&source).unwrap();
    let small = until("a picture", || receiver.take(false));
    assert_eq!((small.width, small.height, &small.rgba[..]), (2, 2, &SMALL[..]));
    let upside_down = until("another", || receiver.take(true));
    assert_eq!(upside_down.rgba[..8], SMALL[8..]);

    use std::io::Write;
    other.stdin.as_mut().unwrap().write_all(b"b").unwrap();
    until("a bigger one", || receiver.take(false).filter(|p| p.width == 1920));
    let start = Instant::now();
    let (mut n, mut torn) = (0, 0);
    while start.elapsed() < Duration::from_secs(1) {
        if let Some(p) = receiver.take(false) {
            n += 1;
            torn += usize::from(p.rgba.iter().any(|b| *b != p.rgba[0]));
        }
    }
    println!("1920 x 1080: {n} pictures in a second, {torn} torn");
    // (Syphon can't promise none: nothing keeps one program from writing while another reads.)
    assert!(n > 20 && torn * 10 <= n, "{torn} of {n} torn");

    drop(other.stdin.take());
    until("its end", || (!receiver.alive()).then_some(()));
    until("the server to go", || (!sources().iter().any(mine)).then_some(()));
    other.wait().unwrap();

    // One that crashes says nothing, and is found gone.
    let mut other =
        Command::new(std::env::current_exe().unwrap()).arg("--share").stdin(Stdio::piped()).spawn().unwrap();
    until("the second server", || sources().into_iter().find(mine));
    other.kill().unwrap();
    other.wait().unwrap();
    until("the crashed server to go", || (!sources().iter().any(mine)).then_some(()));
    println!("{}: ok", latch_host_share::NAME);
}

#[cfg(not(any(target_os = "macos", windows)))]
fn main() {}
