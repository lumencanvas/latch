//! The live host's serial ports, on `serialport`: what [`crate::live::LiveNet`] answers for the
//! `serial_*` calls of [`latch_core::net::Net`].
//!
//! The browser asks the user to pick a port; a native run is given one (`latch run --serial
//! <path>`) and every Serial Port node's chooser picks it. A thread per open port reads, as the
//! browser's read loop does, and files what it got for the node's next frame; writes go straight
//! to the port.
//!
//! A node that holds the port itself (DMX Out: its own settings, a break, its writer flushed) has
//! it as port 0, the chooser's answer, with no reader: its writes, breaks and flushes go straight
//! to the port, a flush waiting at most a second for what was written to go.

use latch_core::net::{SerialEvent, SerialPortInfo, Ticket};
use latch_value::Value;
use latch_value::number::{to_js_string, to_number};
use serialport::SerialPort;
use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::Duration;

/// How long a read waits before it looks at whether the port is closing.
const READ_WAIT: Duration = Duration::from_millis(50);
/// How long a held port's write may wait for room before the interface counts as stuck.
const WRITE_WAIT: Duration = Duration::from_millis(100);
/// How long a held port's flush may wait for what was written to go (`within` in DMX Out).
const FLUSH_WAIT: Duration = Duration::from_secs(1);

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
    /// The port as a node holds it itself (port 0).
    held: Option<Box<dyn SerialPort>>,
    /// Its USB ids, looked up once.
    usb: std::sync::OnceLock<Option<(u16, u16)>>,
}

/// `port.open()`'s message for settings Web Serial refuses.
fn refused(what: &str, v: &Value) -> String {
    format!("Failed to execute 'open' on 'SerialPort': {what} {} is not allowed.", to_js_string(v))
}

/// A port by path at `baud`, or without a line speed for a pseudo-terminal on macOS, which
/// refuses the speed's ioctl (ENOTTY, in nix's words): one has none.
fn open_path(
    path: &str,
    baud: u32,
    shape: impl Fn(serialport::SerialPortBuilder) -> serialport::SerialPortBuilder,
) -> Result<Box<dyn SerialPort>, String> {
    let open = |baud| shape(serialport::new(path, baud)).open();
    match open(baud) {
        Err(e) if cfg!(target_os = "macos") && e.description == "Not a typewriter" => open(0),
        other => other,
    }
    .map_err(|e| e.to_string())
}

impl LiveSerial {
    pub fn open(&mut self, baud: f64) -> Result<Ticket, String> {
        let Some(path) = &self.path else { return Err("No port selected by the user.".into()) };
        if !(baud.is_finite() && baud >= 1.0 && baud <= f64::from(u32::MAX)) {
            return Err(format!("Failed to execute 'open' on 'SerialPort': baudRate {baud} is not allowed."));
        }
        let port = open_path(path, baud as u32, |b| b.timeout(READ_WAIT))?;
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

impl LiveSerial {
    /// `getPorts()`: the chooser's port, once given.
    pub fn listed(&self) -> Vec<SerialPortInfo> {
        let open = self.held.is_some() || !self.ports.is_empty();
        self.path.iter().map(|_| SerialPortInfo { port: 0, usb: self.usb(0), open }).collect()
    }

    /// The chooser's port's USB ids, as the system lists it.
    pub fn usb(&self, port: u64) -> Option<(u16, u16)> {
        let path = self.path.as_deref().filter(|_| port == 0)?;
        *self.usb.get_or_init(|| {
            serialport::available_ports().ok()?.into_iter().find(|p| p.port_name == path).and_then(|p| {
                match p.port_type {
                    serialport::SerialPortType::UsbPort(u) => Some((u.vid, u.pid)),
                    _ => None,
                }
            })
        })
    }

    /// `port.open(options)` for a node that holds the port itself: Web Serial's settings
    /// (`baudRate`, `dataBits` 7 or 8, `stopBits` 1 or 2, `parity`).
    pub fn open_held(&mut self, port: u64, options: &Value) -> Result<(), String> {
        let path = self.path.clone().filter(|_| port == 0).ok_or("No port selected by the user.")?;
        if self.held.is_some() {
            return Err("Failed to execute 'open' on 'SerialPort': The port is already open.".into());
        }
        let get = |k: &str| latch_value::object::get(options, k).into_owned();
        let baud = to_number(&get("baudRate"));
        if !(baud.is_finite() && baud >= 1.0 && baud <= f64::from(u32::MAX)) {
            return Err(refused("baudRate", &get("baudRate")));
        }
        let data_bits = match get("dataBits") {
            Value::Undefined => serialport::DataBits::Eight,
            v if to_number(&v) == 8.0 => serialport::DataBits::Eight,
            v if to_number(&v) == 7.0 => serialport::DataBits::Seven,
            v => return Err(refused("dataBits", &v)),
        };
        let stop_bits = match get("stopBits") {
            Value::Undefined => serialport::StopBits::One,
            v if to_number(&v) == 1.0 => serialport::StopBits::One,
            v if to_number(&v) == 2.0 => serialport::StopBits::Two,
            v => return Err(refused("stopBits", &v)),
        };
        let parity = match get("parity") {
            Value::Undefined => serialport::Parity::None,
            Value::Str(s) if s == "none" => serialport::Parity::None,
            Value::Str(s) if s == "even" => serialport::Parity::Even,
            Value::Str(s) if s == "odd" => serialport::Parity::Odd,
            v => return Err(refused("parity", &v)),
        };
        let shape = |b: serialport::SerialPortBuilder| {
            b.data_bits(data_bits).stop_bits(stop_bits).parity(parity).timeout(WRITE_WAIT)
        };
        self.held = Some(open_path(&path, baud as u32, shape)?);
        Ok(())
    }

    fn held(&mut self, port: u64) -> Result<&mut Box<dyn SerialPort>, String> {
        self.held.as_mut().filter(|_| port == 0).ok_or_else(|| "The port is closed.".into())
    }

    /// `setSignals({ break })`.
    pub fn set_break(&mut self, port: u64, on: bool) -> Result<(), String> {
        let p = self.held(port)?;
        if on { p.set_break() } else { p.clear_break() }.map_err(|e| e.to_string())
    }

    /// A held port's write: handed to the OS, as the browser's write resolves.
    pub fn write_held(&mut self, port: u64, bytes: &[u8]) -> Result<(), String> {
        self.held(port)?.write_all(bytes).map_err(|e| e.to_string())
    }

    /// A held port's writer closed: what was written has gone (`tcdrain`), or a second passed.
    pub fn flush_held(&mut self, port: u64) -> Result<(), String> {
        let mut p = self.held(port)?.try_clone().map_err(|e| e.to_string())?;
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(p.flush().map_err(|e| e.to_string()));
        });
        rx.recv_timeout(FLUSH_WAIT).unwrap_or_else(|_| Err("the interface stopped answering".into()))
    }

    /// A held port closed.
    pub fn close_held(&mut self, port: u64) {
        if port == 0 {
            self.held = None;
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
