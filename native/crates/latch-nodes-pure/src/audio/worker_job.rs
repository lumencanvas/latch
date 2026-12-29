//! What Audio to MIDI, Split Stems and Clone Voice share: a file read from the library or a URL
//! ([`Net::asset_ask`], `looksLikeUrl`), fetched, decoded by the host at the node's rate
//! ([`Net::audio_decode`]) and then handed to the AI worker in one call, each step going on as its
//! answer comes. The node takes the decoded audio and asks the worker itself.

use latch_core::net::{DecodedAudio, Fetched, Net, Request, Ticket};
use latch_value::Value;
use latch_value::number::number_to_string;

/// `looksLikeUrl`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// `fetch(url)`: no options.
fn fetch(url: &str) -> Request {
    Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    }
}

/// Where the job is: waiting on the library, the fetch, the decoder or the worker.
enum Stage {
    Asset(Ticket),
    File(Ticket),
    Decode(Ticket),
    Asked(Ticket),
}

/// What a step of a [`Job`] came to.
pub enum Ended {
    Failed(String),
    Decoded(DecodedAudio),
    Answered(Result<Value, String>),
}

/// One file's way to the worker.
pub struct Job {
    stage: Stage,
    rate: f64,
}

impl Job {
    /// The job up to its first `await`: the library asked for `source`, or a URL fetched.
    pub fn start(net: &mut dyn Net, source: &str, rate: f64) -> Job {
        let stage = if looks_like_url(source) {
            Stage::File(net.fetch(fetch(source)))
        } else {
            Stage::Asset(net.asset_ask(source))
        };
        Job { stage, rate }
    }

    /// The worker has the decoded audio: call `ticket`.
    pub fn asked(&mut self, ticket: Ticket) {
        self.stage = Stage::Asked(ticket);
    }

    /// The worker call, once asked.
    pub fn ticket(&self) -> Option<Ticket> {
        match self.stage {
            Stage::Asked(t) => Some(t),
            _ => None,
        }
    }

    /// As far as the answers go: `None` while it waits (and, unless `answered`, once the worker
    /// has it: its answer is taken at the run). A fetched file is decoded after the frame, so it's
    /// looked at again only at the next pump.
    pub fn pump(&mut self, net: &mut dyn Net, answered: bool) -> Option<Ended> {
        loop {
            match self.stage {
                Stage::Asset(t) => match net.asset_answer(t)? {
                    Some(url) if !url.is_empty() => self.stage = Stage::File(net.fetch(fetch(&url))),
                    _ => return Some(Ended::Failed("the file isn't in this browser's library".into())),
                },
                Stage::File(t) => {
                    return match net.fetched(t)? {
                        Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => {
                            self.stage = Stage::Decode(net.audio_decode(&body, self.rate));
                            None
                        }
                        Fetched::Response { status, .. } => {
                            Some(Ended::Failed(format!("the file didn't load ({})", number_to_string(status))))
                        }
                        Fetched::Failed(m) => Some(Ended::Failed(m)),
                        Fetched::TimedOut => Some(Ended::Failed("The operation was aborted.".into())),
                    };
                }
                Stage::Decode(t) => {
                    return net.audio_decoded(t).map(|r| match r {
                        Ok(audio) => Ended::Decoded(audio),
                        Err(m) => Ended::Failed(m),
                    });
                }
                Stage::Asked(t) => return if answered { net.ai_infer_answer(t).map(Ended::Answered) } else { None },
            }
        }
    }
}

/// `decodeMono`'s mix: each channel's share added in turn, as the app's `Float32Array` does.
pub fn mono(audio: &DecodedAudio) -> Vec<f32> {
    let channels = audio.channels.len() as f64;
    let mut mono = vec![0f32; audio.channels.first().map_or(0, Vec::len)];
    for ch in &audio.channels {
        for (m, &x) in mono.iter_mut().zip(ch) {
            *m = (f64::from(*m) + f64::from(x) / channels) as f32;
        }
    }
    mono
}
