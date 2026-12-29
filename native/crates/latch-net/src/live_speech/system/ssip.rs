//! Speech Dispatcher's protocol, SSIP, over its Unix socket: a command is a line; its reply is lines
//! that begin with one number, each but the last followed by a dash; and what became of a message
//! (7xx) may come at any time but between the two.

use std::ffi::OsString;
use std::io::{self, ErrorKind, Read, Write};
use std::net::TcpStream;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// How long a reply may take: the first starts a synthesizer.
const REPLY: Duration = Duration::from_secs(10);
/// How long a look for what has come waits.
const READ: Duration = Duration::from_millis(10);

pub(super) trait Wire: Read + Write + Send {}
impl<T: Read + Write + Send> Wire for T {}

/// How a message ended: spoken to its end, or cut off.
#[derive(Debug, PartialEq)]
pub(super) enum Ended {
    Said(u64),
    Cut(u64),
}

struct Reply {
    code: u16,
    /// What each line says after its number, the last one's too.
    lines: Vec<String>,
}

impl Reply {
    fn good(&self) -> bool {
        (200..300).contains(&self.code)
    }
}

pub(super) struct Client {
    wire: Box<dyn Wire>,
    /// Come, and not yet a whole line.
    heard: Vec<u8>,
    ended: Vec<Ended>,
}

impl Client {
    /// Speech Dispatcher's own, started if it isn't running, as its library does.
    pub fn connect() -> io::Result<Client> {
        let address = Address::of(|name| std::env::var_os(name));
        let wire = address.open().or_else(|e| {
            let Address::Unix(_) = &address else { return Err(e) };
            let server = std::env::var_os("SPEECHD_CMD").unwrap_or("speech-dispatcher".into());
            // (It leaves the server running behind it, and ends.)
            Command::new(server)
                .arg("--spawn")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()?;
            address.open()
        })?;
        Client::over(wire)
    }

    /// The first words of a connection: who's asking, and to be told how messages end.
    pub fn over(wire: Box<dyn Wire>) -> io::Result<Client> {
        let mut client = Client { wire, heard: Vec::new(), ended: Vec::new() };
        let user: String = std::env::var("USER").unwrap_or_default();
        let user: String = user.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
        let user = if user.is_empty() { "someone" } else { &user };
        client.tell(&format!("SET self CLIENT_NAME {user}:latch:voice"))?;
        client.tell("SET self NOTIFICATION ALL on")?;
        Ok(client)
    }

    /// The next line, none in `wait`.
    fn line(&mut self, wait: Duration) -> io::Result<Option<String>> {
        let until = Instant::now() + wait;
        loop {
            if let Some(end) = self.heard.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = self.heard.drain(..=end).collect();
                return Ok(Some(String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']).to_owned()));
            }
            let mut more = [0; 4096];
            match self.wire.read(&mut more) {
                Ok(0) => return Err(ErrorKind::UnexpectedEof.into()),
                Ok(n) => self.heard.extend(&more[..n]),
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                    if Instant::now() >= until {
                        return Ok(None);
                    }
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) => return Err(e),
            }
        }
    }

    /// The next reply or notice, whole.
    fn next(&mut self, wait: Duration) -> io::Result<Option<Reply>> {
        let Some(mut line) = self.line(wait)? else { return Ok(None) };
        let mut lines = Vec::new();
        loop {
            let code = line.get(..3).and_then(|c| c.parse().ok()).ok_or(ErrorKind::InvalidData)?;
            lines.push(line.get(4..).unwrap_or_default().to_owned());
            if line.as_bytes().get(3) != Some(&b'-') {
                return Ok(Some(Reply { code, lines }));
            }
            line = self.line(REPLY)?.ok_or(ErrorKind::TimedOut)?;
        }
    }

    /// Whether this is a notice, which is kept if it's of a message's end.
    fn noted(&mut self, reply: &Reply) -> bool {
        if let Some(message) = reply.lines[0].parse().ok().filter(|_| reply.lines.len() > 1) {
            match reply.code {
                702 => self.ended.push(Ended::Said(message)),
                703 => self.ended.push(Ended::Cut(message)),
                _ => {}
            }
        }
        (700..800).contains(&reply.code)
    }

    /// What's said, and its reply.
    fn send(&mut self, said: &str) -> io::Result<Reply> {
        self.wire.write_all(said.as_bytes())?;
        self.wire.flush()?;
        loop {
            let reply = self.next(REPLY)?.ok_or(ErrorKind::TimedOut)?;
            if !self.noted(&reply) {
                return Ok(reply);
            }
        }
    }

    /// A command whose refusal is no reason to stop (a voice that has gone, say): whether it was taken.
    pub fn tell(&mut self, command: &str) -> io::Result<bool> {
        Ok(self.send(&format!("{command}\r\n"))?.good())
    }

    /// A list, a line each.
    fn list(&mut self, command: &str) -> io::Result<Vec<String>> {
        let mut reply = self.send(&format!("{command}\r\n"))?;
        reply.lines.pop();
        Ok(if reply.good() { reply.lines } else { Vec::new() })
    }

    /// Every voice there is: the module that has it, and its name. This leaves the connection on the
    /// last module.
    pub fn voices(&mut self) -> io::Result<Vec<(String, String)>> {
        let mut voices = Vec::new();
        for module in self.list("LIST OUTPUT_MODULES")? {
            if self.tell(&format!("SET self OUTPUT_MODULE {module}"))? {
                let names = self.list("LIST SYNTHESIS_VOICES")?;
                let name = |v: &String| v.split('\t').next().unwrap_or_default().to_owned();
                voices.extend(names.iter().map(|v| (module.clone(), name(v))));
            }
        }
        Ok(voices)
    }

    /// `text` to be spoken: the message's number.
    pub fn speak(&mut self, text: &str) -> io::Result<u64> {
        let refused = |r: &Reply| io::Error::other(format!("{} {}", r.code, r.lines.join(" ")));
        let ready = self.send("SPEAK\r\n")?;
        if ready.code != 230 {
            return Err(refused(&ready));
        }
        let mut said = String::new();
        for line in text.lines() {
            // A line of one dot ends the text, so one that begins with a dot is given another.
            if line.starts_with('.') {
                said.push('.');
            }
            said.extend(line.chars().map(|c| if matches!(c, '\r' | '\0') { ' ' } else { c }));
            said.push_str("\r\n");
        }
        said.push_str(".\r\n");
        let queued = self.send(&said)?;
        queued.lines[0].parse().ok().filter(|_| queued.good()).ok_or_else(|| refused(&queued))
    }

    /// The messages that ended since the last look.
    pub fn ended(&mut self) -> io::Result<Vec<Ended>> {
        while let Some(notice) = self.next(Duration::ZERO)? {
            self.noted(&notice);
        }
        Ok(std::mem::take(&mut self.ended))
    }
}

/// Where Speech Dispatcher listens.
#[derive(Debug, PartialEq)]
enum Address {
    Unix(PathBuf),
    Inet(String),
}

impl Address {
    /// As its library finds it: what `SPEECHD_ADDRESS` says, or its socket in the person's runtime
    /// folder (their cache folder, where they have none: GLib's rule).
    fn of(env: impl Fn(&str) -> Option<OsString>) -> Address {
        let said = env("SPEECHD_ADDRESS").and_then(|a| a.into_string().ok()).unwrap_or_default();
        match said.split_once(':') {
            Some(("unix_socket", path)) if !path.is_empty() => return Address::Unix(path.into()),
            Some(("inet_socket", at)) => {
                let (host, port) = at.split_once(':').unwrap_or((at, "6560"));
                return Address::Inet(format!("{}:{port}", if host.is_empty() { "127.0.0.1" } else { host }));
            }
            _ => {}
        }
        let set = |name| env(name).filter(|v| !v.is_empty()).map(PathBuf::from);
        let folder = set("XDG_RUNTIME_DIR")
            .or_else(|| set("XDG_CACHE_HOME"))
            .unwrap_or_else(|| set("HOME").unwrap_or_default().join(".cache"));
        Address::Unix(folder.join("speech-dispatcher/speechd.sock"))
    }

    fn open(&self) -> io::Result<Box<dyn Wire>> {
        Ok(match self {
            Address::Unix(path) => {
                let wire = UnixStream::connect(path)?;
                wire.set_read_timeout(Some(READ))?;
                Box::new(wire)
            }
            Address::Inet(at) => {
                let wire = TcpStream::connect(at)?;
                wire.set_read_timeout(Some(READ))?;
                Box::new(wire)
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_listens_where_its_library_looks() {
        let at = |vars: &[(&str, &str)]| {
            Address::of(|name| vars.iter().find(|(n, _)| *n == name).map(|(_, v)| OsString::from(v)))
        };
        let unix = |p: &str| Address::Unix(p.into());
        assert_eq!(at(&[("XDG_RUNTIME_DIR", "/run/user/7")]), unix("/run/user/7/speech-dispatcher/speechd.sock"));
        assert_eq!(at(&[("HOME", "/home/a")]), unix("/home/a/.cache/speech-dispatcher/speechd.sock"));
        assert_eq!(at(&[("SPEECHD_ADDRESS", "unix_socket:/tmp/my.sock"), ("HOME", "/h")]), unix("/tmp/my.sock"));
        assert_eq!(at(&[("SPEECHD_ADDRESS", "inet_socket:pi:7000")]), Address::Inet("pi:7000".into()));
        assert_eq!(at(&[("SPEECHD_ADDRESS", "inet_socket:pi")]), Address::Inet("pi:6560".into()));
    }
}
