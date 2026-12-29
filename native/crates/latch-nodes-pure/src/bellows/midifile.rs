//! bellowsjs 0.5.2's `src/io/midifile.ts`: the Standard MIDI File reader (`parseMidi`) and writer
//! (`writeMidi`) that MIDI File Player and Recorder reach through `services/midi/midiFile.ts`.
//! `toScore` isn't ported: no node calls it.
//!
//! Errors carry bellows' messages, as the nodes show them (`midi: missing MThd header`). Ticks are
//! `f64`, as JavaScript holds them; a parsed tick is a sum of 28-bit deltas, exact in an `f64`.

/// `DEFAULT_MAX_EVENTS`: the most events a file may hold, across its tracks.
pub const DEFAULT_MAX_EVENTS: u64 = 1_000_000;

/// What happened at a tick (`MidiFileEvent`'s `type` and `data`).
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    NoteOn {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    NoteOff {
        channel: u8,
        note: u8,
        velocity: u8,
    },
    KeyPressure {
        channel: u8,
        note: u8,
        value: u8,
    },
    ControlChange {
        channel: u8,
        controller: u8,
        value: u8,
    },
    ProgramChange {
        channel: u8,
        program: u8,
    },
    ChannelPressure {
        channel: u8,
        value: u8,
    },
    /// The raw 14-bit bend, 0..16383, 8192 the centre.
    PitchBend {
        channel: u8,
        value: u16,
    },
    Tempo {
        us_per_quarter: u32,
    },
    TimeSignature {
        numerator: u8,
        denominator: f64,
        clocks_per_click: u8,
        thirty_seconds_per_quarter: u8,
    },
    /// The name's bytes as Latin-1 characters (`String.fromCharCode` of each).
    TrackName(String),
    EndOfTrack,
    Meta {
        meta_type: u8,
        bytes: Vec<u8>,
    },
    Sysex(Vec<u8>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub tick: f64,
    pub kind: Kind,
}

/// `ParsedMidi`.
#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    pub format: u16,
    pub ticks_per_quarter: u16,
    pub tracks: Vec<Vec<Event>>,
}

/// `encodeVlq`: a non-negative integer as a variable-length quantity.
pub fn encode_vlq(value: f64) -> Result<Vec<u8>, String> {
    if value.fract() != 0.0 || !value.is_finite() || !(0.0..=f64::from(0x0fff_ffff)).contains(&value) {
        return Err(format!("midi: VLQ out of range: {}", latch_value::number::number_to_string(value)));
    }
    let value = value as u32;
    let mut bytes = vec![(value & 0x7f) as u8];
    let mut v = value >> 7;
    while v > 0 {
        bytes.insert(0, ((v & 0x7f) | 0x80) as u8);
        v >>= 7;
    }
    Ok(bytes)
}

/// `decodeVlq`, over the bytes up to `end`: the value and where it ends.
fn decode_vlq(bytes: &[u8], offset: usize) -> Result<(u32, usize), String> {
    let mut value: u32 = 0;
    let mut i = offset;
    for _ in 0..4 {
        let Some(&b) = bytes.get(i) else { return Err("midi: truncated VLQ".into()) };
        i += 1;
        value = (value << 7) | u32::from(b & 0x7f);
        if b & 0x80 == 0 {
            return Ok((value, i));
        }
    }
    Err("midi: VLQ longer than 4 bytes".into())
}

const END: &str = "midi: unexpected end of data";

/// `ByteReader`: `pos` may run past `end` (a header longer than the file), as in JavaScript.
struct Reader<'a> {
    b: &'a [u8],
    pos: i64,
    end: i64,
}

impl Reader<'_> {
    fn remaining(&self) -> i64 {
        self.end - self.pos
    }

    fn u8(&mut self) -> Result<u8, String> {
        if self.pos >= self.end {
            return Err(END.into());
        }
        self.pos += 1;
        Ok(self.b[(self.pos - 1) as usize])
    }

    fn peek(&self) -> Result<u8, String> {
        if self.pos >= self.end {
            return Err(END.into());
        }
        Ok(self.b[self.pos as usize])
    }

    /// A channel message's data byte: the high bit clear.
    fn u7(&mut self) -> Result<u8, String> {
        let b = self.u8()?;
        if b > 0x7f {
            return Err(format!("midi: invalid data byte 0x{b:x} in channel message"));
        }
        Ok(b)
    }

    fn u16(&mut self) -> Result<u16, String> {
        Ok((u16::from(self.u8()?) << 8) | u16::from(self.u8()?))
    }

    fn u32(&mut self) -> Result<u32, String> {
        let (a, b, c, d) = (self.u8()?, self.u8()?, self.u8()?, self.u8()?);
        Ok(u32::from_be_bytes([a, b, c, d]))
    }

    fn bytes(&mut self, n: i64) -> Result<Vec<u8>, String> {
        if self.pos + n > self.end {
            return Err(END.into());
        }
        let out = self.b[self.pos as usize..(self.pos + n) as usize].to_vec();
        self.pos += n;
        Ok(out)
    }

    fn vlq(&mut self) -> Result<u32, String> {
        if self.pos < 0 || self.pos > self.end {
            return Err("midi: truncated VLQ".into());
        }
        let (value, next) = decode_vlq(&self.b[..self.end as usize], self.pos as usize)?;
        self.pos = next as i64;
        Ok(value)
    }
}

/// `ascii`: each byte as the character of that code (Latin-1).
fn ascii(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| char::from(b)).collect()
}

fn parse_track(r: &mut Reader<'_>, velocity_zero_is_note_off: bool, left: &mut u64) -> Result<Vec<Event>, String> {
    let mut events = Vec::new();
    let mut tick = 0.0;
    let mut running: u8 = 0;
    while r.remaining() > 0 {
        if *left == 0 {
            return Err("midi: event count exceeds maxEvents".into());
        }
        *left -= 1;
        tick += f64::from(r.vlq()?);
        let mut status = r.peek()?;
        if status < 0x80 {
            if running == 0 {
                return Err("midi: data byte with no running status".into());
            }
            status = running;
        } else {
            r.pos += 1;
        }
        let kind = if status == 0xff {
            running = 0;
            let meta_type = r.u8()?;
            let len = r.vlq()?;
            let body = r.bytes(i64::from(len))?;
            if meta_type == 0x51 && len == 3 {
                Kind::Tempo {
                    us_per_quarter: (u32::from(body[0]) << 16) | (u32::from(body[1]) << 8) | u32::from(body[2]),
                }
            } else if meta_type == 0x58 && len == 4 && body[0] >= 1 && body[1] <= 15 {
                Kind::TimeSignature {
                    numerator: body[0],
                    denominator: latch_value::math::pow(2.0, f64::from(body[1])),
                    clocks_per_click: body[2],
                    thirty_seconds_per_quarter: body[3],
                }
            } else if meta_type == 0x03 {
                Kind::TrackName(ascii(&body))
            } else if meta_type == 0x2f {
                Kind::EndOfTrack
            } else {
                Kind::Meta { meta_type, bytes: body }
            }
        } else if status == 0xf0 || status == 0xf7 {
            running = 0;
            let len = r.vlq()?;
            Kind::Sysex(r.bytes(i64::from(len))?)
        } else {
            running = status;
            let (kind, channel) = (status & 0xf0, status & 0x0f);
            let d1 = r.u7()?;
            match kind {
                0x90 => {
                    let velocity = r.u7()?;
                    if velocity == 0 && velocity_zero_is_note_off {
                        Kind::NoteOff { channel, note: d1, velocity: 0 }
                    } else {
                        Kind::NoteOn { channel, note: d1, velocity }
                    }
                }
                0x80 => Kind::NoteOff { channel, note: d1, velocity: r.u7()? },
                0xa0 => Kind::KeyPressure { channel, note: d1, value: r.u7()? },
                0xb0 => Kind::ControlChange { channel, controller: d1, value: r.u7()? },
                0xc0 => Kind::ProgramChange { channel, program: d1 },
                0xd0 => Kind::ChannelPressure { channel, value: d1 },
                0xe0 => Kind::PitchBend { channel, value: u16::from(d1) | (u16::from(r.u7()?) << 7) },
                _ => return Err(format!("midi: unexpected status byte 0x{status:x}")),
            }
        };
        events.push(Event { tick, kind });
    }
    Ok(events)
}

/// `parseMidi(buf)`, with its default options (a velocity-0 note on is a note off; at most
/// [`DEFAULT_MAX_EVENTS`] events).
pub fn parse_midi(bytes: &[u8]) -> Result<Parsed, String> {
    parse_midi_with(bytes, true, DEFAULT_MAX_EVENTS)
}

pub fn parse_midi_with(bytes: &[u8], velocity_zero_is_note_off: bool, max_events: u64) -> Result<Parsed, String> {
    let mut left = max_events;
    let mut r = Reader { b: bytes, pos: 0, end: bytes.len() as i64 };
    if r.remaining() < 14 || ascii(&r.bytes(4)?) != "MThd" {
        return Err("midi: missing MThd header".into());
    }
    let header_len = r.u32()?;
    if header_len < 6 {
        return Err("midi: MThd too short".into());
    }
    let format = r.u16()?;
    if format > 2 {
        return Err(format!("midi: unknown format {format}"));
    }
    let track_count = r.u16()?;
    let division = r.u16()?;
    if division & 0x8000 != 0 {
        return Err("midi: SMPTE time division is not supported".into());
    }
    if division == 0 {
        return Err("midi: zero ticks per quarter".into());
    }
    r.pos += i64::from(header_len) - 6;

    let mut tracks = Vec::new();
    while tracks.len() < usize::from(track_count) && r.remaining() >= 8 {
        let id = ascii(&r.bytes(4)?);
        let len = i64::from(r.u32()?);
        if r.remaining() < len {
            return Err("midi: truncated chunk".into());
        }
        if id != "MTrk" {
            // The spec requires readers to skip alien chunks.
            r.pos += len;
            continue;
        }
        let mut track = Reader { b: bytes, pos: r.pos, end: r.pos + len };
        tracks.push(parse_track(&mut track, velocity_zero_is_note_off, &mut left)?);
        r.pos += len;
    }
    if tracks.len() != usize::from(track_count) {
        return Err(format!("midi: expected {track_count} tracks, found {}", tracks.len()));
    }
    Ok(Parsed { format, ticks_per_quarter: division, tracks })
}

/// `ToInt32(v) & mask`, as `v & 0x7f` works on a JavaScript number.
fn mask(v: f64, m: i32) -> u8 {
    (latch_value::number::to_int32(v) & m) as u8
}

fn write_event(out: &mut Vec<u8>, ev: &Event) -> Result<(), String> {
    let ch = |c: u8| c & 0x0f;
    match &ev.kind {
        Kind::NoteOn { channel, note, velocity } => out.extend([0x90 | ch(*channel), note & 0x7f, velocity & 0x7f]),
        Kind::NoteOff { channel, note, velocity } => out.extend([0x80 | ch(*channel), note & 0x7f, velocity & 0x7f]),
        Kind::KeyPressure { channel, note, value } => out.extend([0xa0 | ch(*channel), note & 0x7f, value & 0x7f]),
        Kind::ControlChange { channel, controller, value } => {
            out.extend([0xb0 | ch(*channel), controller & 0x7f, value & 0x7f]);
        }
        Kind::ProgramChange { channel, program } => out.extend([0xc0 | ch(*channel), program & 0x7f]),
        Kind::ChannelPressure { channel, value } => out.extend([0xd0 | ch(*channel), value & 0x7f]),
        Kind::PitchBend { channel, value } => {
            let v = value & 0x3fff;
            out.extend([0xe0 | ch(*channel), (v & 0x7f) as u8, (v >> 7) as u8]);
        }
        Kind::Tempo { us_per_quarter } => {
            let t = us_per_quarter & 0x00ff_ffff;
            out.extend([0xff, 0x51, 3, (t >> 16) as u8, (t >> 8) as u8, t as u8]);
        }
        Kind::TimeSignature { numerator, denominator, clocks_per_click, thirty_seconds_per_quarter } => {
            let dd = latch_value::number::js_round(latch_value::math::log2(*denominator));
            out.extend([0xff, 0x58, 4, *numerator, mask(dd, 0xff)]);
            out.extend([*clocks_per_click, *thirty_seconds_per_quarter]);
        }
        Kind::TrackName(text) => {
            let units: Vec<u16> = text.encode_utf16().collect();
            out.extend([0xff, 0x03]);
            out.extend(encode_vlq(units.len() as f64)?);
            out.extend(units.iter().map(|u| (u & 0xff) as u8));
        }
        Kind::EndOfTrack => out.extend([0xff, 0x2f, 0]),
        Kind::Meta { meta_type, bytes } => {
            out.extend([0xff, meta_type & 0x7f]);
            out.extend(encode_vlq(bytes.len() as f64)?);
            out.extend(bytes);
        }
        Kind::Sysex(bytes) => {
            out.push(0xf0);
            out.extend(encode_vlq(bytes.len() as f64)?);
            out.extend(bytes);
        }
    }
    Ok(())
}

/// `writeMidi(tracks, ticksPerQuarter)`: format 0 for one track, else 1; each track sorted by
/// tick (stably), with an end of track added where it lacks one.
pub fn write_midi(tracks: &[Vec<Event>], ticks_per_quarter: f64) -> Result<Vec<u8>, String> {
    if ticks_per_quarter.fract() != 0.0 || !(1.0..=f64::from(0x7fff)).contains(&ticks_per_quarter) {
        return Err(format!(
            "midi: invalid ticks per quarter {}",
            latch_value::number::number_to_string(ticks_per_quarter)
        ));
    }
    if tracks.is_empty() {
        return Err("midi: no tracks".into());
    }
    let tpq = ticks_per_quarter as u16;
    let n = tracks.len();
    let mut out = vec![0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6];
    out.extend([0, u8::from(n > 1), (n >> 8) as u8, n as u8]);
    out.extend([(tpq >> 8) as u8, tpq as u8]);
    for track in tracks {
        let mut sorted: Vec<&Event> = track.iter().collect();
        // Stable: equal ticks keep their order (`a.ev.tick - b.ev.tick || a.i - b.i`).
        sorted.sort_by(|a, b| a.tick.partial_cmp(&b.tick).unwrap_or(std::cmp::Ordering::Equal));
        let mut body = Vec::new();
        let mut last_tick = 0.0;
        for ev in &sorted {
            body.extend(encode_vlq(ev.tick - last_tick)?);
            last_tick = ev.tick;
            write_event(&mut body, ev)?;
        }
        if sorted.last().is_none_or(|e| e.kind != Kind::EndOfTrack) {
            body.extend([0, 0xff, 0x2f, 0]);
        }
        out.extend([0x4d, 0x54, 0x72, 0x6b]);
        out.extend((body.len() as u32).to_be_bytes());
        out.extend(body);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(tick: f64, kind: Kind) -> Event {
        Event { tick, kind }
    }

    #[test]
    fn a_written_file_reads_back() {
        let tracks = vec![
            vec![ev(0.0, Kind::Tempo { us_per_quarter: 500_000 })],
            vec![
                ev(0.0, Kind::TrackName("Keys \u{e9}".into())),
                ev(0.0, Kind::NoteOn { channel: 0, note: 60, velocity: 127 }),
                ev(240.0, Kind::NoteOff { channel: 0, note: 60, velocity: 0 }),
                ev(300.0, Kind::PitchBend { channel: 3, value: 16383 }),
                ev(300.0, Kind::ControlChange { channel: 15, controller: 74, value: 1 }),
            ],
        ];
        let bytes = write_midi(&tracks, 480.0).unwrap();
        let parsed = parse_midi(&bytes).unwrap();
        assert_eq!((parsed.format, parsed.ticks_per_quarter), (1, 480));
        let mut want = tracks.clone();
        for t in &mut want {
            let end = t.last().unwrap().tick;
            t.push(ev(end, Kind::EndOfTrack));
        }
        assert_eq!(parsed.tracks, want);
    }

    #[test]
    fn running_status_and_velocity_zero() {
        // MThd, format 0, one track, 96 tpq; a note on, then a running-status note on at velocity 0.
        let mut f = b"MThd\0\0\0\x06\0\0\0\x01\0\x60MTrk\0\0\0\x0b".to_vec();
        f.extend([0x00, 0x91, 60, 100, 0x60, 60, 0, 0x00, 0xff, 0x2f, 0]);
        let t = &parse_midi(&f).unwrap().tracks[0];
        assert_eq!(t[1], ev(96.0, Kind::NoteOff { channel: 1, note: 60, velocity: 0 }));
        assert_eq!(
            parse_midi_with(&f, false, 10).unwrap().tracks[0][1].kind,
            Kind::NoteOn { channel: 1, note: 60, velocity: 0 }
        );
        assert_eq!(parse_midi_with(&f, true, 2).unwrap_err(), "midi: event count exceeds maxEvents");
    }

    #[test]
    fn refusals_say_what_bellows_says() {
        let header = |rest: &[u8]| [b"MThd\0\0\0\x06".as_slice(), rest].concat();
        assert_eq!(parse_midi(b"MThd").unwrap_err(), "midi: missing MThd header");
        assert_eq!(parse_midi(&header(&[0, 3, 0, 1, 0, 96])).unwrap_err(), "midi: unknown format 3");
        assert_eq!(
            parse_midi(&header(&[0, 0, 0, 1, 0x80, 1])).unwrap_err(),
            "midi: SMPTE time division is not supported"
        );
        assert_eq!(parse_midi(&header(&[0, 0, 0, 1, 0, 0])).unwrap_err(), "midi: zero ticks per quarter");
        assert_eq!(parse_midi(&header(&[0, 0, 0, 2, 0, 96])).unwrap_err(), "midi: expected 2 tracks, found 0");
        let track = |body: &[u8]| {
            let mut f = header(&[0, 0, 0, 1, 0, 96]);
            f.extend(b"MTrk");
            f.extend((body.len() as u32).to_be_bytes());
            f.extend(body);
            f
        };
        assert_eq!(parse_midi(&track(&[0, 60, 1])).unwrap_err(), "midi: data byte with no running status");
        assert_eq!(
            parse_midi(&track(&[0, 0x90, 0x80, 1])).unwrap_err(),
            "midi: invalid data byte 0x80 in channel message"
        );
        assert_eq!(parse_midi(&track(&[0, 0xf1, 1])).unwrap_err(), "midi: unexpected status byte 0xf1");
        assert_eq!(parse_midi(&track(&[0x80, 0x80, 0x80, 0x80, 0])).unwrap_err(), "midi: VLQ longer than 4 bytes");
        assert_eq!(parse_midi(&track(&[0x80])).unwrap_err(), "midi: truncated VLQ");
        assert_eq!(parse_midi(&track(&[0, 0x90, 60])).unwrap_err(), "midi: unexpected end of data");
        assert_eq!(parse_midi(&track(&[0, 0xff, 0x01, 5, 1])).unwrap_err(), "midi: unexpected end of data");
        let mut short = track(&[0, 0xff, 0x2f, 0]);
        short.truncate(short.len() - 1);
        assert_eq!(parse_midi(&short).unwrap_err(), "midi: truncated chunk");
        // An alien chunk is skipped; a time signature with a 2^16 denominator stays raw meta.
        let mut alien = header(&[0, 0, 0, 1, 0, 96]);
        alien.extend(b"XFIL\0\0\0\x01\x07");
        alien.extend(b"MTrk\0\0\0\x0c\0\xff\x58\x04\x04\x10\x18\x08\0\xff\x2f\0");
        let t = &parse_midi(&alien).unwrap().tracks[0];
        assert_eq!(t[0].kind, Kind::Meta { meta_type: 0x58, bytes: vec![4, 16, 24, 8] });
    }

    #[test]
    fn vlqs_round_trip_within_their_range() {
        for v in [0.0, 127.0, 128.0, 16_383.0, 16_384.0, 268_435_455.0] {
            let b = encode_vlq(v).unwrap();
            assert_eq!(decode_vlq(&b, 0).unwrap(), (v as u32, b.len()));
        }
        assert_eq!(encode_vlq(268_435_456.0).unwrap_err(), "midi: VLQ out of range: 268435456");
        assert_eq!(encode_vlq(-1.0).unwrap_err(), "midi: VLQ out of range: -1");
        assert_eq!(encode_vlq(1.5).unwrap_err(), "midi: VLQ out of range: 1.5");
    }
}
