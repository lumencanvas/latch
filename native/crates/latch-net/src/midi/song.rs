//! `services/midi/midiFile.ts`: a parsed Standard MIDI File as timed messages ([`Song`],
//! `buildSong`), the player that walks it against the clock ([`Player`], `SongPlayer`), and a
//! take of what was played, written as a file ([`Take`], `SongRecorder`). Files are read and
//! written by bellows ([`latch_nodes_pure::bellows::midifile`]).
//!
//! Times are "song ms": the file's own timing through its tempo map. Playback runs at a rate (1 =
//! the file's tempo; a BPM override scales it, keeping the file's tempo changes in proportion).
//! Arithmetic is the TypeScript's, in `f64`, rounded where it rounds.

use super::Message;
use indexmap::IndexMap;
use latch_nodes_pure::bellows::midifile::{Event, Kind, Parsed, parse_midi, write_midi};
use latch_value::Value;
use latch_value::number::js_round;

/// `MAX_SONG_EVENTS`: the most events a song keeps.
pub const MAX_SONG_EVENTS: usize = 200_000;

/// `SongEvent`.
#[derive(Debug, Clone, PartialEq)]
pub struct SongEvent {
    /// Song ms from the start.
    pub ms: f64,
    /// The file track it came from (0-based).
    pub track: usize,
    pub msg: Message,
}

/// `Song`.
#[derive(Debug, Clone)]
pub struct Song {
    pub events: Vec<SongEvent>,
    /// To the last event (at least one beat), in song ms.
    pub duration_ms: f64,
    /// The file's first tempo (120 when it has none).
    pub bpm: f64,
    /// Each track's name ('' when it has none): one array, given out as the same value each
    /// frame, as the TypeScript gives `song.trackNames`.
    pub track_names: Value,
    pub ticks_per_quarter: f64,
}

/// `toMessage`: the channel messages, as the app's `MidiMessage`s.
fn to_message(kind: &Kind) -> Option<Message> {
    Some(match *kind {
        Kind::NoteOn { channel, note, velocity } if velocity > 0 => Message::NoteOn { channel, note, velocity },
        Kind::NoteOn { channel, note, .. } => Message::NoteOff { channel, note, velocity: 0 },
        Kind::NoteOff { channel, note, velocity } => Message::NoteOff { channel, note, velocity },
        Kind::ControlChange { channel, controller, value } => Message::Cc { channel, controller, value },
        Kind::ProgramChange { channel, program } => Message::Program { channel, program },
        Kind::ChannelPressure { channel, value } => Message::Pressure { channel, value },
        Kind::KeyPressure { channel, note, value } => Message::PolyPressure { channel, note, value },
        Kind::PitchBend { channel, value } => Message::Bend { channel, value },
        _ => return None,
    })
}

/// A stretch of the tempo map: from `tick` (at `ms`) on, `us` microseconds a quarter.
struct Segment {
    tick: f64,
    ms: f64,
    us: f64,
}

/// `buildSong`: a parsed file as timed messages, its tempo map applied.
pub fn build_song(parsed: &Parsed) -> Song {
    let tpq = if parsed.ticks_per_quarter > 0 { f64::from(parsed.ticks_per_quarter) } else { 480.0 };
    // The tempo map: tempo events from every track, by tick (stably).
    let mut tempos: Vec<(f64, f64)> = parsed
        .tracks
        .iter()
        .flatten()
        .filter_map(|e| match e.kind {
            Kind::Tempo { us_per_quarter } if us_per_quarter > 0 => Some((e.tick, f64::from(us_per_quarter))),
            _ => None,
        })
        .collect();
    tempos.sort_by(|a, b| a.0.total_cmp(&b.0));
    // Whole steps rounded to the microsecond: 480 ticks at 500 000 µs is exactly 500 ms.
    let span = |ticks: f64, us: f64| js_round((ticks * us) / tpq) / 1000.0;
    let mut segments = vec![Segment { tick: 0.0, ms: 0.0, us: 500_000.0 }];
    for &(tick, us) in &tempos {
        let last = segments.last().expect("one segment at least");
        let seg = Segment { tick, ms: last.ms + span(tick - last.tick, last.us), us };
        if tick == last.tick {
            *segments.last_mut().expect("one segment at least") = seg;
        } else {
            segments.push(seg);
        }
    }
    let ms_at = |tick: f64| -> f64 {
        let (mut lo, mut hi) = (0, segments.len() - 1);
        while lo < hi {
            let mid = (lo + hi + 1) >> 1;
            if segments[mid].tick <= tick {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        let s = &segments[lo];
        js_round((s.ms + span(tick - s.tick, s.us)) * 1000.0) / 1000.0
    };

    let mut events = Vec::new();
    let mut names: Vec<String> = Vec::new();
    let mut last_tick: f64 = 0.0;
    for (i, track) in parsed.tracks.iter().enumerate() {
        names.push(String::new());
        for e in track {
            if let Kind::TrackName(text) = &e.kind
                && names[i].is_empty()
            {
                // `.slice(0, 80)`: the name is Latin-1, one UTF-16 unit a character.
                names[i] = text.chars().take(80).collect();
            }
            last_tick = last_tick.max(e.tick);
            if let Some(msg) = to_message(&e.kind)
                && events.len() < MAX_SONG_EVENTS
            {
                events.push(SongEvent { ms: ms_at(e.tick), track: i, msg });
            }
        }
    }
    // Stable by time: at one moment a track's note-off stays before its next note-on.
    events.sort_by(|a, b| a.ms.total_cmp(&b.ms));
    let first = tempos.iter().find(|t| t.0 == 0.0).or(tempos.first());
    Song {
        events,
        duration_ms: ms_at(last_tick).max(ms_at(tpq)),
        bpm: first.map_or(120.0, |&(_, us)| js_round((60_000_000.0 / us) * 100.0) / 100.0),
        track_names: Value::array(names.into_iter().map(Value::from).collect()),
        ticks_per_quarter: tpq,
    }
}

/// `parseSong(bytes)`: a .mid file's bytes as a song, or bellows' refusal.
pub fn parse_song(bytes: &[u8]) -> Result<Song, String> {
    parse_midi(bytes).map(|p| build_song(&p))
}

/// `ScheduledEvent`: an event and the `performance.now()` time it's due.
pub struct Scheduled<'a> {
    pub event: &'a SongEvent,
    pub at: f64,
}

/// `SongPlayer`: walks a song against the clock. Play time runs on without wrapping (song ms ×
/// loops), so a loop is the same events again one duration later. Two readers: [`Player::due`]
/// gives what has happened since the last call (for outputs), [`Player::ahead`] what is due in
/// the next few ms (for timestamped MIDI sends), each exactly once.
pub struct Player {
    pub playing: bool,
    looping: bool,
    rate: f64,
    anchor_now: f64,
    anchor_play: f64,
    due_until: f64,
    sent_until: f64,
    ended: bool,
}

impl Default for Player {
    fn default() -> Self {
        Player {
            playing: false,
            looping: false,
            rate: 1.0,
            anchor_now: 0.0,
            anchor_play: 0.0,
            due_until: 0.0,
            sent_until: 0.0,
            ended: false,
        }
    }
}

impl Player {
    /// Start from the top at `now`.
    pub fn play(&mut self, now: f64) {
        self.playing = true;
        self.ended = false;
        self.anchor_now = now;
        self.anchor_play = 0.0;
        // An event at 0 is due at once.
        self.due_until = -1.0;
        self.sent_until = -1.0;
    }

    pub fn stop(&mut self) {
        self.playing = false;
    }

    /// Loop on or off. Turned off part-way through a later pass, the play position (and both
    /// readers) move back into this pass, so the song plays on to its end.
    pub fn set_loop(&mut self, song: &Song, looping: bool, now: f64) {
        if looping == self.looping {
            return;
        }
        let d = song.duration_ms;
        if !looping && d > 0.0 {
            let play = self.play_at(now);
            let base = (play / d).floor() * d;
            if base > 0.0 {
                self.anchor_play = play - base;
                self.anchor_now = now;
                self.due_until = (-1f64).max(self.due_until - base);
                self.sent_until = (-1f64).max(self.sent_until - base);
            }
        }
        self.looping = looping;
    }

    /// Change speed without jumping: 1 = the file's tempo.
    pub fn set_rate(&mut self, rate: f64, now: f64) {
        let r = 0.01f64.max(16f64.min(if rate.is_finite() { rate } else { 1.0 }));
        if r == self.rate {
            return;
        }
        self.anchor_play = self.play_at(now);
        self.anchor_now = now;
        self.rate = r;
    }

    /// Song position at `now`, in song ms (within the loop).
    pub fn position(&self, song: &Song, now: f64) -> f64 {
        let d = song.duration_ms;
        let p = if self.playing { self.play_at(now) } else { 0.0 };
        if self.looping { p % d } else { p.min(d) }
    }

    /// What happened since the last call, and whether the song ended with it.
    pub fn due<'s>(&mut self, song: &'s Song, now: f64) -> (Vec<&'s SongEvent>, bool) {
        if !self.playing {
            return (Vec::new(), false);
        }
        let to = self.cap(song, self.play_at(now));
        let events = self.between(song, self.due_until, to).into_iter().map(|(e, _)| e).collect();
        self.due_until = to;
        if !self.looping && to >= song.duration_ms && !self.ended {
            self.ended = true;
            self.playing = false;
            return (events, true);
        }
        (events, false)
    }

    /// What is due before `now + ahead_ms`, each with its time, not given before.
    pub fn ahead<'s>(&mut self, song: &'s Song, now: f64, ahead_ms: f64) -> Vec<Scheduled<'s>> {
        if !self.playing && !self.ended {
            return Vec::new();
        }
        let to = self.cap(song, self.play_at(now + ahead_ms));
        let out = self
            .between(song, self.sent_until, to)
            .into_iter()
            .map(|(event, play)| Scheduled { event, at: self.anchor_now + (play - self.anchor_play) / self.rate })
            .collect();
        self.sent_until = self.sent_until.max(to);
        out
    }

    fn play_at(&self, now: f64) -> f64 {
        self.anchor_play + 0f64.max(now - self.anchor_now) * self.rate
    }

    fn cap(&self, song: &Song, play: f64) -> f64 {
        if self.looping { play } else { play.min(song.duration_ms) }
    }

    /// Events with play time in (from, to], in order, loops unrolled.
    fn between<'s>(&self, song: &'s Song, from: f64, to: f64) -> Vec<(&'s SongEvent, f64)> {
        let mut out = Vec::new();
        let d = song.duration_ms;
        if to <= from || song.events.is_empty() || d <= 0.0 {
            return out;
        }
        let first = 0f64.max((0f64.max(from) / d).floor());
        let last = if self.looping { (to / d).floor() } else { 0.0 };
        let mut k = first;
        while k <= last {
            let base = k * d;
            for ev in &song.events {
                let play = base + ev.ms;
                if play > to {
                    break;
                }
                // Events at the very end (the last note-offs) play at the seam, before the next
                // loop's first.
                if play > from {
                    out.push((ev, play));
                }
            }
            // A tiny loop at a huge rate: drop the rest of this frame.
            if out.len() > 10_000 {
                break;
            }
            k += 1.0;
        }
        out
    }
}

/// `RECORD_TPQ`: ticks a beat in a recorded file.
pub const RECORD_TPQ: f64 = 480.0;

/// `SongRecorder`: a take's messages, each at ms from its start.
pub struct Take {
    pub started_at: f64,
    pub events: Vec<(f64, Message)>,
    /// Notes on now, by channel and note, in the order first held (a `Map`).
    held: IndexMap<(u8, u8), ()>,
}

impl Take {
    pub fn new(started_at: f64) -> Take {
        Take { started_at, events: Vec::new(), held: IndexMap::new() }
    }

    /// `add(msg, at)`: notes, controllers, programs, pressures and bends, up to
    /// [`MAX_SONG_EVENTS`]; anything else is left out.
    pub fn add(&mut self, msg: &Message, at: f64) {
        use Message::*;
        if !matches!(
            msg,
            NoteOn { .. }
                | NoteOff { .. }
                | Cc { .. }
                | Program { .. }
                | Pressure { .. }
                | PolyPressure { .. }
                | Bend { .. }
        ) || self.events.len() >= MAX_SONG_EVENTS
        {
            return;
        }
        let ms = (at - self.started_at).max(0.0);
        match *msg {
            NoteOn { channel, note, .. } => {
                self.held.insert((channel, note), ());
            }
            NoteOff { channel, note, .. } => {
                self.held.shift_remove(&(channel, note));
            }
            _ => {}
        }
        self.events.push((ms, msg.clone()));
    }

    /// `fileEvents(bpm, endAt, name)`: the file's one track at `bpm`, with the notes still held
    /// released at `end_at`.
    pub fn file_events(&self, bpm: f64, end_at: f64, name: &str) -> Vec<Event> {
        let ticks_per_ms = (RECORD_TPQ * bpm.max(1.0)) / 60_000.0;
        let tick = |ms: f64| js_round(ms * ticks_per_ms).max(0.0);
        let us = js_round(60_000_000.0 / bpm.max(1.0)) as u32;
        let mut out = vec![Event { tick: 0.0, kind: Kind::Tempo { us_per_quarter: us } }];
        if !name.is_empty() {
            out.push(Event { tick: 0.0, kind: Kind::TrackName(name.into()) });
        }
        let mut sorted: Vec<&(f64, Message)> = self.events.iter().collect();
        sorted.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        for (ms, msg) in sorted {
            let kind = match *msg {
                Message::NoteOn { channel, note, velocity } => {
                    Kind::NoteOn { channel, note, velocity: velocity.max(1) }
                }
                Message::NoteOff { channel, note, velocity } => Kind::NoteOff { channel, note, velocity },
                Message::Cc { channel, controller, value } => Kind::ControlChange { channel, controller, value },
                Message::Program { channel, program } => Kind::ProgramChange { channel, program },
                Message::Pressure { channel, value } => Kind::ChannelPressure { channel, value },
                Message::PolyPressure { channel, note, value } => Kind::KeyPressure { channel, note, value },
                Message::Bend { channel, value } => Kind::PitchBend { channel, value },
                _ => continue,
            };
            out.push(Event { tick: tick(*ms), kind });
        }
        let end = tick((end_at - self.started_at).max(0.0));
        for &(channel, note) in self.held.keys() {
            out.push(Event { tick: end, kind: Kind::NoteOff { channel, note, velocity: 0 } });
        }
        out
    }

    /// `write(bpm, endAt, name)`: the .mid, or why bellows couldn't write it.
    pub fn write(&self, bpm: f64, end_at: f64, name: &str) -> Result<Vec<u8>, String> {
        write_midi(&[self.file_events(bpm, end_at, name)], RECORD_TPQ)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_nodes_pure::bellows::midifile::{Event, write_midi};

    fn ev(tick: f64, kind: Kind) -> Event {
        Event { tick, kind }
    }

    /// The player's test file: 120 BPM; C4 on channel 1 (track 1), E4 on channel 10 (track 2),
    /// each half a beat.
    fn file() -> Vec<u8> {
        write_midi(
            &[
                vec![ev(0.0, Kind::Tempo { us_per_quarter: 500_000 })],
                vec![
                    ev(0.0, Kind::TrackName("Keys".into())),
                    ev(0.0, Kind::NoteOn { channel: 0, note: 60, velocity: 127 }),
                    ev(240.0, Kind::NoteOff { channel: 0, note: 60, velocity: 0 }),
                ],
                vec![
                    ev(480.0, Kind::NoteOn { channel: 9, note: 64, velocity: 64 }),
                    ev(720.0, Kind::NoteOff { channel: 9, note: 64, velocity: 0 }),
                ],
            ],
            480.0,
        )
        .unwrap()
    }

    #[test]
    fn a_song_is_its_events_in_song_ms() {
        let s = parse_song(&file()).unwrap();
        assert_eq!((s.bpm, s.duration_ms), (120.0, 750.0));
        assert_eq!(s.track_names, Value::array(vec!["".into(), "Keys".into(), "".into()]));
        let at: Vec<(f64, usize)> = s.events.iter().map(|e| (e.ms, e.track)).collect();
        assert_eq!(at, vec![(0.0, 1), (250.0, 1), (500.0, 2), (750.0, 2)]);
    }

    #[test]
    fn tempo_changes_bend_the_clock() {
        // 96 tpq: 120 BPM, then 60 BPM from tick 96 (one beat in).
        let f = write_midi(
            &[vec![
                ev(0.0, Kind::Tempo { us_per_quarter: 500_000 }),
                ev(96.0, Kind::Tempo { us_per_quarter: 1_000_000 }),
                ev(192.0, Kind::NoteOn { channel: 0, note: 1, velocity: 1 }),
            ]],
            96.0,
        )
        .unwrap();
        let s = parse_song(&f).unwrap();
        assert_eq!(s.events[0].ms, 1500.0);
        assert_eq!(s.bpm, 120.0);
    }

    #[test]
    fn the_player_gives_each_event_once_and_ends() {
        let s = parse_song(&file()).unwrap();
        let mut p = Player::default();
        p.play(1000.0);
        let notes = |v: Vec<&SongEvent>| v.iter().map(|e| e.ms).collect::<Vec<_>>();
        let (e, end) = p.due(&s, 1000.0);
        assert_eq!((notes(e), end), (vec![0.0], false));
        let ahead: Vec<f64> = p.ahead(&s, 1000.0, 300.0).iter().map(|x| x.at).collect();
        assert_eq!(ahead, vec![1000.0, 1250.0]);
        p.set_rate(2.0, 1100.0);
        let (e, end) = p.due(&s, 1300.0);
        assert_eq!((notes(e), end), (vec![250.0, 500.0], false));
        let (e, end) = p.due(&s, 1500.0);
        assert_eq!((notes(e), end), (vec![750.0], true));
        assert!(!p.playing);
        assert_eq!(p.position(&s, 1500.0), 0.0);
    }

    #[test]
    fn a_loop_comes_round_and_turning_it_off_finishes_this_pass() {
        let s = parse_song(&file()).unwrap();
        let mut p = Player::default();
        p.set_loop(&s, true, 0.0);
        p.play(0.0);
        let _ = p.due(&s, 0.0);
        let (e, _) = p.due(&s, 1000.0);
        let ms: Vec<f64> = e.iter().map(|e| e.ms).collect();
        // The last note-off and the next pass's first note at the seam, in that order.
        assert_eq!(ms, vec![250.0, 500.0, 750.0, 0.0, 250.0]);
        assert_eq!(p.position(&s, 1000.0), 250.0);
        p.set_loop(&s, false, 1000.0);
        let (e, end) = p.due(&s, 1500.0);
        assert_eq!((e.len(), end), (2, true));
    }
}
