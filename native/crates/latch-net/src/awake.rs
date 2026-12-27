//! The display held awake: Main Output's Keep Screen Awake, an Output Window's, and a kiosk's. In
//! the app that's the browser's wake lock, or Electron's (`src/main/power.ts`).
//!
//! macOS and most Linux systems come with a program that holds it for as long as it runs, which
//! ends with this one however that ends; Windows has a call for the thread that asks.

/// One hold, until it's dropped. The display sleeps again when every one is.
pub struct Awake(#[allow(dead_code)] Option<hold::Hold>);

impl Awake {
    /// Holds it. A system that can't says why once, and the show goes on.
    pub fn hold() -> Awake {
        let held = hold::Hold::new();
        if let Err(e) = &held {
            static SAID: std::sync::Once = std::sync::Once::new();
            SAID.call_once(|| eprintln!("latch: can't keep the screen awake: {e}"));
        }
        Awake(held.ok())
    }
}

#[cfg(not(windows))]
mod hold {
    use std::process::{Child, Command, Stdio};

    pub struct Hold(Child);

    impl Hold {
        pub fn new() -> std::io::Result<Hold> {
            let mut command = if cfg!(target_os = "macos") {
                let mut c = Command::new("/usr/bin/caffeinate");
                // Until this process is gone.
                c.args(["-d", "-i", "-w", &std::process::id().to_string()]);
                c
            } else {
                let mut c = Command::new("systemd-inhibit");
                // `cat` runs until its stdin closes: this process's end of it does.
                c.args(["--what=idle:sleep", "--who=LATCH", "--why=A flow is playing", "cat"]);
                c
            };
            command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map(Hold)
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[cfg(all(test, target_os = "macos"))]
    #[test]
    fn it_is_held_until_dropped() {
        let held = || {
            let out = Command::new("pmset").args(["-g", "assertions"]).output().unwrap();
            let who = format!("caffeinate asserting on behalf of Process ID {}", std::process::id());
            String::from_utf8_lossy(&out.stdout).contains(&who)
        };
        let hold = Hold::new().unwrap();
        let since = std::time::Instant::now();
        while !held() {
            assert!(since.elapsed().as_secs() < 5, "never held");
        }
        drop(hold);
        assert!(!held());
    }
}

#[cfg(windows)]
mod hold {
    use std::sync::atomic::{AtomicU32, Ordering};

    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_SYSTEM_REQUIRED: u32 = 1;
    const ES_DISPLAY_REQUIRED: u32 = 2;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetThreadExecutionState(flags: u32) -> u32;
    }

    /// The system keeps one state a thread, not a count. (The flow and its windows share theirs.)
    static HOLDS: AtomicU32 = AtomicU32::new(0);

    pub struct Hold(());

    impl Hold {
        pub fn new() -> std::io::Result<Hold> {
            // SAFETY: a call that takes flags and gives flags.
            let before = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) };
            if before == 0 {
                return Err(std::io::Error::other("Windows refused"));
            }
            HOLDS.fetch_add(1, Ordering::Relaxed);
            Ok(Hold(()))
        }
    }

    impl Drop for Hold {
        fn drop(&mut self) {
            if HOLDS.fetch_sub(1, Ordering::Relaxed) == 1 {
                // SAFETY: as above.
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            }
        }
    }
}
