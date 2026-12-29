//! Voices (`host/speech.ts`).

use super::js::{get, items, message, num, on, text};
use js_sys::{Array, Object, Reflect};
use latch_core::net::{SpeechEvent, SpeechOptions, VoiceAsk, VoiceNow};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type SpeechHost;

    #[wasm_bindgen(method)]
    pub fn supported(this: &SpeechHost) -> bool;
    #[wasm_bindgen(method, catch, js_name = speak)]
    fn js_speak(this: &SpeechHost, text: &str, opts: &Object) -> Result<f64, JsValue>;
    #[wasm_bindgen(method)]
    pub fn cancel(this: &SpeechHost);
    #[wasm_bindgen(method, js_name = events)]
    fn js_events(this: &SpeechHost, id: f64) -> Array;
    #[wasm_bindgen(method, js_name = kokoroAgreed)]
    pub fn kokoro_agreed(this: &SpeechHost) -> bool;
    #[wasm_bindgen(method, catch, js_name = voice)]
    fn js_voice(this: &SpeechHost, node: &str, ask: &Object) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, js_name = voiceDrop)]
    pub fn voice_drop(this: &SpeechHost, node: &str);
}

fn object(fields: &[(&str, JsValue)]) -> Object {
    let o = Object::new();
    for (k, v) in fields {
        let _ = Reflect::set(&o, &(*k).into(), v);
    }
    o
}

impl SpeechHost {
    pub fn speak(&self, text: &str, opts: &SpeechOptions) -> Result<Option<u64>, String> {
        let opts = object(&[
            ("rate", opts.rate.into()),
            ("pitch", opts.pitch.into()),
            ("volume", opts.volume.into()),
            ("voiceName", opts.voice.as_str().into()),
        ]);
        let id = self.js_speak(text, &opts).map_err(|e| message(&e))?;
        Ok((id > 0.0).then_some(id as u64))
    }

    pub fn events(&self, id: u64) -> Vec<SpeechEvent> {
        let events = self.js_events(id as f64);
        items(&events)
            .map(|e| match (get(&e, "start").as_f64(), get(&e, "word").as_f64()) {
                (Some(at), _) => SpeechEvent::Start(at),
                (_, Some(word)) => SpeechEvent::Boundary(word as usize),
                _ if on(&e, "ended") => SpeechEvent::End,
                _ => SpeechEvent::Error,
            })
            .collect()
    }

    pub fn voice(&self, node: &str, ask: &VoiceAsk<'_>) -> Result<VoiceNow, String> {
        let ask = object(&[
            ("engine", ask.manner.engine.id().into()),
            ("voice", ask.manner.voice.into()),
            ("language", ask.manner.language.into()),
            ("mood", ask.manner.mood.into()),
            ("rate", ask.manner.rate.into()),
            ("volume", ask.volume.into()),
            ("stop", ask.stop.into()),
            ("say", ask.say.map_or(JsValue::NULL, JsValue::from)),
        ]);
        let now = self.js_voice(node, &ask).map_err(|e| message(&e))?;
        Ok(VoiceNow {
            speaking: on(&now, "speaking"),
            level: num(&now, "level"),
            status: text(&now, "status"),
            spoken: num(&now, "spoken"),
            error: Some(text(&now, "error")).filter(|e| !e.is_empty()),
        })
    }
}
