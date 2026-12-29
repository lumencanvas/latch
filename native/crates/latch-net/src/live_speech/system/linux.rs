//! Speech Dispatcher, which every desktop's screen reader speaks through, asked as Chromium asks it
//! (content/browser/speech/tts_linux.cc). It says when a message ends, not where it is in it.

use super::ssip::{Client, Ended};
use super::{Ask, Events, LOOK, is_asked, setting};
use latch_core::net::{SpeechEvent, SpeechOptions};
use latch_value::math::log10;
use std::io;
use std::sync::mpsc::{Receiver, RecvTimeoutError};

pub(super) fn run(asked: &Receiver<Ask>, events: &Events) {
    talk(asked, events, &Client::connect);
}

/// Chromium's scale: a third to three times the voice's own, as -100 to 100.
fn scale(v: f64) -> i32 {
    (100.0 * log10(setting(v, 0.334, 3.0)) / log10(3.0)) as i32
}

type Connect<'a> = &'a dyn Fn() -> io::Result<Client>;

struct Dispatcher<'a> {
    connect: Connect<'a>,
    /// The connection, with the Voice it was opened for: a new one is on the system's own.
    open: Option<(Client, String)>,
}

impl Dispatcher<'_> {
    fn opened(&self, voice: &str) -> io::Result<Client> {
        let mut client = (self.connect)()?;
        if !voice.trim().is_empty() {
            // (asked on a connection of their own, which going through the modules changes)
            let voices = (self.connect)()?.voices()?;
            if let Some((module, name)) = voices.iter().find(|(m, n)| is_asked(&format!("{n} {m}"), voice)) {
                client.tell(&format!("SET self OUTPUT_MODULE {module}"))?;
                client.tell(&format!("SET self SYNTHESIS_VOICE {name}"))?;
            }
        }
        Ok(client)
    }

    /// `text` begun, cutting off what was being said: the message's number.
    fn speak(&mut self, text: &str, opts: &SpeechOptions) -> io::Result<u64> {
        let kept = self.open.take().filter(|(_, voice)| *voice == opts.voice);
        let was_kept = kept.is_some();
        let mut client = match kept {
            Some((client, _)) => client,
            None => self.opened(&opts.voice)?,
        };
        match say(&mut client, text, opts) {
            // A server that ended meanwhile is started again.
            Err(_) if was_kept => self.speak(text, opts),
            said => {
                let said = said?;
                self.open = Some((client, opts.voice.clone()));
                Ok(said)
            }
        }
    }

    fn hush(&mut self) {
        if let Some((client, _)) = &mut self.open
            && client.tell("CANCEL self").is_err()
        {
            self.open = None;
        }
    }

    fn ended(&mut self) -> io::Result<Vec<Ended>> {
        let Some((client, _)) = &mut self.open else { return Ok(Vec::new()) };
        client.ended().inspect_err(|_| self.open = None)
    }
}

fn say(client: &mut Client, text: &str, opts: &SpeechOptions) -> io::Result<u64> {
    client.tell("CANCEL self")?;
    client.tell(&format!("SET self RATE {}", scale(opts.rate)))?;
    client.tell(&format!("SET self PITCH {}", scale(opts.pitch)))?;
    client.tell(&format!("SET self VOLUME {}", (setting(opts.volume, 0.0, 1.0) * 200.0 - 100.0) as i32))?;
    client.speak(text)
}

fn talk(asked: &Receiver<Ask>, events: &Events, connect: Connect<'_>) {
    let mut voice = Dispatcher { connect, open: None };
    // The utterance being spoken, and its message.
    let mut current: Option<(u64, u64)> = None;
    loop {
        match asked.recv_timeout(LOOK) {
            Ok(Ask::Speak(id, text, opts)) => {
                current = match voice.speak(&text, &opts) {
                    Ok(message) => Some((id, message)),
                    Err(e) => {
                        eprintln!(
                            "latch: no voice, which Speech Dispatcher gives on Linux (the packages speech-dispatcher \
                             and speech-dispatcher-espeak-ng): {e}"
                        );
                        events.push(id, SpeechEvent::Error);
                        None
                    }
                };
            }
            Ok(Ask::Cancel) => {
                current = None;
                voice.hush();
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return voice.hush(),
        }
        let ended = voice.ended();
        let Some((id, message)) = current else { continue };
        let how = match &ended {
            Ok(all) if all.contains(&Ended::Said(message)) => SpeechEvent::End,
            // By another program's message, or a server that went.
            Ok(all) if !all.contains(&Ended::Cut(message)) => continue,
            _ => SpeechEvent::Error,
        };
        events.push(id, how);
        current = None;
    }
}

#[cfg(test)]
mod tests;
