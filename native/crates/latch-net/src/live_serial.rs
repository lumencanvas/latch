//! The live host's serial ports, on `serialport`: what [`crate::live::LiveNet`] answers for the
//! `serial_*` calls of [`latch_core::net::Net`].
//!
//! The browser asks the user to pick a port; a native run is given one (`latch run --serial
//! <path>`) and every Serial Port node's chooser picks it. A thread per open port reads, as the
//! browser's read loop does, and files what it got for the node's next frame; writes go straight
//! to the port.

use latch_core::net::{SerialEvent, Ticket};
use serialport::SerialPort;
use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::Duration;

/// How long a read waits before it looks at whether the port is closing.
const READ_WAIT: Duration = Duration::from_millis(50);

struct Open {
    port: Box<dyn SerialPort>,
    heard: Arc<Mutex<Vec<SerialEvent>>>,
    closing: Arc<AtomicBool>,
    reader: Option<JoinHandle<()>>,
}

impl Open {
    fn close(mut self) {
        self.closing.store(true, Ordering::Relaxed);
        if let Some(t) = self.reader.take() {
            let _ = t.join();
        }
    }
}

#[derive(Default)]
pub struct LiveSerial {
    /// The port the chooser picks; `None`: the chooser is cancelled.
    pub path: Option<String>,
    ports: HashMap<Ticket, Open>,
    next: Ticket,
}

impl LiveSerial {
    pub fn open(&mut self, baud: f64) -> Result<Ticket, String> {
        let Some(path) = &self.path else { return Err("No port selected by the user.".into()) };
        if !(baud.is_finite() && baud >= 1.0 && baud <= f64::from(u32::MAX)) {
            return Err(format!("Failed to execute 'open' on 'SerialPort': baudRate {baud} is not allowed."));
        }
        let open = |baud| serialport::new(path, baud).timeout(READ_WAIT).open();
        let port = match open(baud as u32) {
            // macOS sets the speed with an ioctl a pseudo-terminal refuses (ENOTTY, in nix's
            // words); one has no line speed, so open it without.
            Err(e) if cfg!(target_os = "macos") && e.description == "Not a typewriter" => open(0),
            other => other,
        }
        .map_err(|e| e.to_string())?;
        let mut reading = port.try_clone().map_err(|e| e.to_string())?;
        let heard: Arc<Mutex<Vec<SerialEvent>>> = Arc::default();
        let closing: Arc<AtomicBool> = Arc::default();
        let (h, c) = (Arc::clone(&heard), Arc::clone(&closing));
        let reader = std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let file = |e: SerialEvent| h.lock().unwrap_or_else(PoisonError::into_inner).push(e);
            while !c.load(Ordering::Relaxed) {
                match reading.read(&mut buf) {
                    // End of file: the far end is gone (unplugged; a pseudo-terminal's other end
                    // closed). A pause is a timeout, not this. The browser errors the stream with a
                    // NetworkError, and the read loop stops for good.
                    Ok(0) => {
                        file(SerialEvent::End(Some(("NetworkError".into(), "The device has been lost.".into()))));
                        break;
                    }
                    Ok(n) => file(SerialEvent::Data(buf[..n].to_vec())),
                    Err(e)
                        if matches!(e.kind(), ErrorKind::TimedOut | ErrorKind::Interrupted | ErrorKind::WouldBlock) => {
                    }
                    Err(e) => {
                        // What the browser says when the device goes.
                        file(SerialEvent::End(Some(("NetworkError".into(), e.to_string()))));
                        break;
                    }
                }
            }
        });
        self.next += 1;
        self.ports.insert(self.next, Open { port, heard, closing, reader: Some(reader) });
        Ok(self.next)
    }

    pub fn read(&mut self, port: Ticket) -> Vec<SerialEvent> {
        self.ports
            .get(&port)
            .map(|p| std::mem::take(&mut *p.heard.lock().unwrap_or_else(PoisonError::into_inner)))
            .unwrap_or_default()
    }

    pub fn write(&mut self, port: Ticket, bytes: &[u8]) -> Result<(), String> {
        let p = self.ports.get_mut(&port).ok_or("The port is closed.")?;
        // Handed to the OS, as the browser's write resolves; not drained (`flush` is `tcdrain`,
        // which waits for the far end).
        p.port.write_all(bytes).map_err(|e| e.to_string())
    }

    pub fn close(&mut self, port: Ticket) {
        if let Some(p) = self.ports.remove(&port) {
            p.close();
        }
    }
}

impl Drop for LiveSerial {
    fn drop(&mut self) {
        for (_, p) in self.ports.drain() {
            p.close();
        }
    }
}
