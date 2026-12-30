//! The audio classifier, on a thread of its own: its answers land as a frame starts, as the browser's
//! resolve between frames.

use crate::ffi::*;
use crate::{error, fetch_model, items, open_library, symbol, text};
use latch_core::net::{AudioCategory, Ticket};
use libloading::Library;
use std::collections::HashMap;
use std::ffi::c_char;
use std::sync::mpsc::{Receiver, Sender, channel};

use crate::ffi::Classify as Classify_;

/// What the audio thread is asked.
struct Classify {
    ticket: Ticket,
    samples: Vec<f32>,
    rate: f64,
}

pub(crate) type AudioAnswer = Result<Option<Vec<AudioCategory>>, String>;

/// The audio thread: where it's asked, where it answers, and its end.
struct AudioThread {
    asks: Option<Sender<Classify>>,
    answers: Receiver<(Ticket, AudioAnswer)>,
    ended: Receiver<()>,
}

/// How long a stop waits for the classification under way. Longer than any takes; a thread still
/// fetching its model isn't in the library yet, and needn't be waited for.
const AUDIO_STOP: std::time::Duration = std::time::Duration::from_secs(2);

impl Drop for AudioThread {
    /// The thread let finish and close its classifier: one still in the library as the process
    /// ends aborts it (the library's statics are gone by then).
    fn drop(&mut self) {
        self.asks = None;
        let _ = self.ended.recv_timeout(AUDIO_STOP);
    }
}

/// The classifier, as the host asks it.
pub(crate) struct Ears {
    /// The audio thread, made on the first classification.
    audio: Option<AudioThread>,
    /// The classifier is loading (`isLoading('audio')`): from the first ask until the thread says.
    pub loading: bool,
    audio_loaded: Receiver<()>,
    audio_loaded_tx: Sender<()>,
    tickets: Ticket,
    /// Answers landed, until asked for.
    answers: HashMap<Ticket, AudioAnswer>,
    /// Answers in from the thread since the last frame started.
    arriving: Vec<(Ticket, AudioAnswer)>,
}

impl Default for Ears {
    fn default() -> Self {
        let (audio_loaded_tx, audio_loaded) = channel();
        Ears {
            audio: None,
            loading: false,
            audio_loaded,
            audio_loaded_tx,
            tickets: 0,
            answers: HashMap::new(),
            arriving: Vec::new(),
        }
    }
}

impl Ears {
    pub fn classify(&mut self, samples: &[f32], rate: f64) -> Ticket {
        if self.audio.is_none() {
            let (ask_tx, ask_rx) = channel();
            let (ans_tx, ans_rx) = channel();
            let (end_tx, ended) = channel();
            let loaded = self.audio_loaded_tx.clone();
            let run = move || {
                audio_thread(ask_rx, ans_tx, loaded);
                let _ = end_tx.send(());
            };
            if std::thread::Builder::new().name("latch-mediapipe-audio".into()).spawn(run).is_err() {
                return 0;
            }
            self.audio = Some(AudioThread { asks: Some(ask_tx), answers: ans_rx, ended });
            self.loading = true;
        }
        self.tickets += 1;
        let ticket = self.tickets;
        if let Some(ask) = self.audio.as_ref().and_then(|a| a.asks.as_ref()) {
            let _ = ask.send(Classify { ticket, samples: samples.to_vec(), rate });
        }
        ticket
    }

    pub fn answer(&mut self, ticket: Ticket) -> Option<AudioAnswer> {
        self.answers.remove(&ticket)
    }

    pub fn frame_start(&mut self) {
        if self.audio_loaded.try_recv().is_ok() {
            self.loading = false;
        }
        if let Some(audio) = &self.audio {
            self.arriving.extend(audio.answers.try_iter());
        }
        self.answers.extend(self.arriving.drain(..));
    }
}

/// The audio thread: the library and the classifier made on its first ask, then each ask
/// classified in turn.
fn audio_thread(asks: Receiver<Classify>, answers: Sender<(Ticket, AudioAnswer)>, loaded: Sender<()>) {
    let made = (|| -> Result<(Library, TaskPtr), String> {
        let lib = open_library("mediapipe_tasks_audio")?;
        let model = fetch_model("audio")?;
        let create: Create<MpAudioClassifierOptions> = symbol(&lib, "MpAudioClassifierCreate")?;
        // Every class's score (YAMNet has 521): each node keeps its own top few.
        let mut options = MpAudioClassifierOptions {
            base_options: MpBaseOptions::model(model.as_ptr()),
            classifier_options: MpClassifierOptions::new(-1, 0.0),
            running_mode: MP_AUDIO_CLIPS,
            result_callback: std::ptr::null(),
            result_callback_user_data: std::ptr::null_mut(),
        };
        let mut ptr: TaskPtr = std::ptr::null_mut();
        let mut err: *mut c_char = std::ptr::null_mut();
        // SAFETY: as `MediaPipe::ensure`.
        let status = unsafe { create(&mut options, &mut ptr, &mut err) };
        if status != MP_OK || ptr.is_null() {
            return Err(error(&lib, status, err));
        }
        Ok((lib, ptr))
    })();
    let _ = loaded.send(());
    for ask in asks {
        let answer = match &made {
            Err(e) => Err(e.clone()),
            Ok((lib, ptr)) => classify(lib, *ptr, ask.samples, ask.rate),
        };
        if answers.send((ask.ticket, answer)).is_err() {
            break;
        }
    }
    if let Ok((lib, ptr)) = made
        && let Ok(close) = symbol::<Close>(&lib, "MpAudioClassifierClose")
    {
        // SAFETY: made above, closed once.
        unsafe { close(ptr, std::ptr::null_mut()) };
    }
}

/// `classify(samples, rate)` and `pickAudioChunk`: the first chunk whose first head scored any class.
fn classify(lib: &Library, ptr: TaskPtr, mut samples: Vec<f32>, rate: f64) -> AudioAnswer {
    if samples.is_empty() {
        return Ok(None);
    }
    let run: Classify_ = symbol(lib, "MpAudioClassifierClassify")?;
    let close: CloseResult<MpAudioClassifierResult> = symbol(lib, "MpAudioClassifierCloseResult")?;
    let data = MpAudioData {
        num_channels: 1,
        sample_rate: rate,
        audio_data: samples.as_mut_ptr(),
        audio_data_size: samples.len(),
    };
    // SAFETY: an all-zero result is the empty one the call fills.
    let mut result: MpAudioClassifierResult = unsafe { std::mem::zeroed() };
    let mut err: *mut c_char = std::ptr::null_mut();
    // SAFETY: `data` points at `samples`, which outlive the call.
    let status = unsafe { run(ptr, &data, &mut result, &mut err) };
    if status != MP_OK {
        return Err(error(lib, status, err));
    }
    let picked = items(result.results, result.results_count.max(0) as u32).iter().find_map(|r| {
        let head = items(r.classifications, r.classifications_count).first()?;
        let cats = items(head.categories, head.categories_count);
        (!cats.is_empty()).then(|| {
            cats.iter().map(|c| AudioCategory { name: text(c.category_name), score: f64::from(c.score) }).collect()
        })
    });
    // SAFETY: the result the call filled, closed once.
    unsafe { close(&mut result) };
    Ok(picked)
}
