//! SAPI 5's `ISpVoice`, called as Chromium calls it (content/browser/speech/tts_win.cc): the newer
//! voices (OneCore's) looked through before the older, and each word said as it's reached.

use super::said::{Said, rate};
use super::{Ask, Events, LOOK, is_asked, setting};
use latch_core::net::{SpeechEvent, SpeechOptions};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use windows::Win32::Media::Speech::{
    ISpObjectToken, ISpObjectTokenCategory, ISpVoice, SPCAT_VOICES, SPEI_END_INPUT_STREAM, SPEI_RESERVED1,
    SPEI_RESERVED2, SPEI_WORD_BOUNDARY, SPEVENT, SPEVENTENUM, SPF_ASYNC, SPF_IS_NOT_XML, SPF_IS_XML,
    SPF_PURGEBEFORESPEAK, SpObjectTokenCategory, SpVoice,
};
use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree};
use windows::core::{PCWSTR, Result, w};

const ONECORE_VOICES: PCWSTR = w!("HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices");

/// The utterance being spoken: SAPI's number for it, and what it was given to say.
struct Current {
    id: u64,
    stream: u32,
    said: Said,
}

struct Voice {
    sapi: ISpVoice,
    /// The voice a person chose in Windows' settings.
    own: ISpObjectToken,
}

pub(super) fn run(asked: &Receiver<Ask>, events: &Events) {
    let voice = Voice::new().inspect_err(|e| eprintln!("latch: no voice from Windows: {e}")).ok();
    let mut current: Option<Current> = None;
    loop {
        match asked.recv_timeout(LOOK) {
            Ok(Ask::Speak(id, text, opts)) => {
                current = voice.as_ref().and_then(|v| {
                    v.speak(id, &text, &opts).inspect_err(|e| eprintln!("latch: Windows couldn't speak: {e}")).ok()
                });
                if current.is_none() {
                    events.push(id, SpeechEvent::Error);
                }
            }
            Ok(Ask::Cancel) => {
                current = None;
                voice.iter().for_each(Voice::hush);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return voice.iter().for_each(Voice::hush),
        }
        if let Some(voice) = &voice {
            voice.hear(&mut current, events);
        }
    }
}

impl Voice {
    fn new() -> Result<Voice> {
        // Safety: COM is started on this thread, the only one to use what it makes. `SetInterest`
        // takes SPFEI's masks: each event's bit, with the two that say it's one.
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let sapi: ISpVoice = CoCreateInstance(&SpVoice, None, CLSCTX_ALL)?;
            let events = [SPEI_WORD_BOUNDARY, SPEI_END_INPUT_STREAM, SPEI_RESERVED1, SPEI_RESERVED2]
                .iter()
                .fold(0, |mask, e| mask | 1u64 << e.0);
            sapi.SetInterest(events, events)?;
            let own = sapi.GetVoice()?;
            Ok(Voice { sapi, own })
        }
    }

    fn speak(&self, id: u64, text: &str, opts: &SpeechOptions) -> Result<Current> {
        let said = Said::new(text, opts.pitch);
        let asked = if opts.voice.trim().is_empty() { None } else { voice_called(&opts.voice) };
        let form = if said.xml { SPF_IS_XML } else { SPF_IS_NOT_XML };
        let mut stream = 0;
        // Safety: the text ends with a 0 and, though it's spoken later, SAPI copies it.
        unsafe {
            self.sapi.SetVoice(asked.as_ref().unwrap_or(&self.own))?;
            self.sapi.SetRate(rate(opts.rate))?;
            self.sapi.SetVolume((setting(opts.volume, 0.0, 1.0) * 100.0) as u16)?;
            let flags = SPF_ASYNC.0 | SPF_PURGEBEFORESPEAK.0 | form.0;
            self.sapi.Speak(PCWSTR(said.wide.as_ptr()), flags as u32, Some(&mut stream))?;
        }
        Ok(Current { id, stream, said })
    }

    /// Silent, now.
    fn hush(&self) {
        // Safety: SAPI's own way to stop: nothing to say, before all else.
        let _ = unsafe { self.sapi.Speak(PCWSTR::null(), SPF_PURGEBEFORESPEAK.0 as u32, None) };
    }

    /// What SAPI has said since the last look, of the current utterance.
    fn hear(&self, current: &mut Option<Current>, events: &Events) {
        loop {
            let (mut event, mut n) = (SPEVENT::default(), 0);
            // Safety: room for the one event asked for. None of those of interest carries an object
            // or a string to let go of.
            if unsafe { self.sapi.GetEvents(1, &mut event, &mut n) }.is_err() || n == 0 {
                return;
            }
            let Some(c) = current.as_ref().filter(|c| c.stream == event.ulStreamNum) else { continue };
            match SPEVENTENUM(event._bitfield & 0xffff) {
                SPEI_WORD_BOUNDARY => {
                    if let Some(at) = c.said.index(event.lParam.0 as usize) {
                        events.push(c.id, SpeechEvent::Boundary(at));
                    }
                }
                SPEI_END_INPUT_STREAM => {
                    events.push(c.id, SpeechEvent::End);
                    *current = None;
                }
                _ => {}
            }
        }
    }
}

/// The first voice whose name has `asked` in it.
fn voice_called(asked: &str) -> Option<ISpObjectToken> {
    // Safety: used on the thread COM was started on.
    [ONECORE_VOICES, SPCAT_VOICES].into_iter().find_map(|kept| unsafe {
        let category: ISpObjectTokenCategory = CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_ALL).ok()?;
        category.SetId(kept, false).ok()?;
        let voices = category.EnumTokens(PCWSTR::null(), PCWSTR::null()).ok()?;
        let mut n = 0;
        voices.GetCount(&mut n).ok()?;
        (0..n).filter_map(|i| voices.Item(i).ok()).find(|v| name(v).is_some_and(|name| is_asked(&name, asked)))
    })
}

/// A voice's name, as Chrome lists it: "Microsoft Zira - English (United States)".
fn name(voice: &ISpObjectToken) -> Option<String> {
    // Safety: the string is SAPI's to give and ours to free, once.
    unsafe {
        let given = voice.GetStringValue(PCWSTR::null()).ok()?;
        let name = given.to_string().ok();
        CoTaskMemFree(Some(given.as_ptr() as *const _));
        name
    }
}
