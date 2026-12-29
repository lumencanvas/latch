//! The live host's serial ports, on `serialport`: what [`crate::live::LiveNet`] answers for the
//! `serial_*` calls of [`latch_core::net::Net`].
//!
//! The browser asks the user to pick a port; a native run is given one (`latch run --serial
//! <port>`, a path or a USB device) and every Serial Port node's chooser picks it. A thread per open port reads, as the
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

/// The port a run is given.
#[derive(Debug, Clone, PartialEq)]
pub enum Choice {
    Path(String),
    /// A USB interface, wherever it's plugged in today: `usb:0403:6001`, or
    /// `usb:0403:6001:A50285BI` to tell it from another like it.
    Usb {
        ids: (u16, u16),
        serial: Option<String>,
    },
}

impl Choice {
    pub fn parse(text: &str) -> Choice {
        let usb = text.strip_prefix("usb:").and_then(|rest| {
            let mut parts = rest.splitn(3, ':');
            let mut id = || u16::from_str_radix(parts.next()?, 16).ok();
            let ids = (id()?, id()?);
            Some(Choice::Usb { ids, serial: parts.next().filter(|s| !s.is_empty()).map(str::to_owned) })
        });
        usb.unwrap_or_else(|| Choice::Path(text.to_owned()))
    }

    /// Whether a port the system lists is the one named.
    fn is(&self, port: &serialport::SerialPortInfo) -> bool {
        match (self, &port.port_type) {
            (Choice::Path(path), _) => port.port_name == *path,
            (Choice::Usb { ids, serial }, serialport::SerialPortType::UsbPort(u)) => {
                (u.vid, u.pid) == *ids
                    && (serial.is_none() || u.serial_number == *serial)
                    // A Mac lists each port twice; its tty.* waits for a carrier.
                    && !port.port_name.starts_with("/dev/tty.")
            }
            _ => false,
        }
    }

    /// Where it is now.
    fn path(&self) -> Result<String, String> {
        match self {
            Choice::Path(path) => Ok(path.clone()),
            Choice::Usb { ids: (vid, pid), .. } => serialport::available_ports()
                .ok()
                .and_then(|ports| ports.into_iter().find(|p| self.is(p)))
                .map(|p| p.port_name)
                .ok_or_else(|| format!("The interface chosen (USB {vid:04x}:{pid:04x}) isn't plugged in.")),
        }
    }
}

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
    pub choice: Option<Choice>,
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
    fn path(&self) -> Result<String, String> {
        self.choice.as_ref().ok_or("No port selected by the user.")?.path()
    }

    pub fn open(&mut self, baud: f64) -> Result<Ticket, String> {
        let path = self.path()?;
        if !(baud.is_finite() && baud >= 1.0 && baud <= f64::from(u32::MAX)) {
            return Err(format!("Failed to execute 'open' on 'SerialPort': baudRate {baud} is not allowed."));
        }
        let port = open_path(&path, baud as u32, |b| b.timeout(READ_WAIT))?;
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
    /// `getPorts()`: the chooser's port, once given (a USB interface, while it's plugged in).
    pub fn listed(&self) -> Vec<SerialPortInfo> {
        let open = self.held.is_some() || !self.ports.is_empty();
        self.path().iter().map(|_| SerialPortInfo { port: 0, usb: self.usb(0), open }).collect()
    }

    /// The chooser's port's USB ids, as the system lists it.
    pub fn usb(&self, port: u64) -> Option<(u16, u16)> {
        let choice = self.choice.as_ref().filter(|_| port == 0)?;
        if let Choice::Usb { ids, .. } = choice {
            return Some(*ids);
        }
        *self.usb.get_or_init(|| {
            serialport::available_ports().ok()?.into_iter().find(|p| choice.is(p)).and_then(|p| match p.port_type {
                serialport::SerialPortType::UsbPort(u) => Some((u.vid, u.pid)),
                _ => None,
            })
        })
    }

    /// `port.open(options)` for a node that holds the port itself: Web Serial's settings
    /// (`baudRate`, `dataBits` 7 or 8, `stopBits` 1 or 2, `parity`).
    pub fn open_held(&mut self, port: u64, options: &Value) -> Result<(), String> {
        let path = if port == 0 { self.path()? } else { return Err("No port selected by the user.".into()) };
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_usb_interface_is_named_by_its_ids() {
        let usb = |serial: Option<&str>| Choice::Usb { ids: (0x0403, 0x6001), serial: serial.map(str::to_owned) };
        assert_eq!(Choice::parse("usb:0403:6001"), usb(None));
        assert_eq!(Choice::parse("usb:0403:6001:A5:02"), usb(Some("A5:02")));
        for path in ["/dev/ttyUSB0", "COM3", "usb:zz:6001", "usb:0403"] {
            assert_eq!(Choice::parse(path), Choice::Path(path.into()));
        }
    }

    #[test]
    fn it_is_found_wherever_it_is_plugged_in() {
        let port = |name: &str, serial: Option<&str>| serialport::SerialPortInfo {
            port_name: name.into(),
            port_type: serialport::SerialPortType::UsbPort(serialport::UsbPortInfo {
                vid: 0x0403,
                pid: 0x6001,
                serial_number: serial.map(str::to_owned),
                manufacturer: None,
                product: None,
            }),
        };
        let any = Choice::parse("usb:0403:6001");
        assert!(any.is(&port("/dev/ttyUSB1", None)) && any.is(&port("/dev/cu.usbserial-1", Some("A"))));
        assert!(!any.is(&port("/dev/tty.usbserial-1", Some("A"))), "a Mac's other name for it waits for a carrier");
        let one = Choice::parse("usb:0403:6001:A");
        assert!(one.is(&port("COM3", Some("A"))) && !one.is(&port("COM4", Some("B"))) && !one.is(&port("COM5", None)));
        assert!(!Choice::parse("usb:2341:0043").is(&port("COM3", None)));
    }
}
