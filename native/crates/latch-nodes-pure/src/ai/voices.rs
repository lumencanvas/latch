//! A cloned voice on a wire, and who speaks as Zonos3 mini: src/renderer/services/ai/zonosVoices.ts

use latch_value::number::to_js_string;
use latch_value::{Map, Value, base64};

/// `VOICE_SIZE`: how many numbers a voice is.
const VOICE_SIZE: usize = 192;
const ENGINE: &str = "zonos3-mini";
/// The first of the presets.
const PRESET: &str = "English/Savannah_en-American_F_1";

/// `clonedVoiceOf(embedding)`.
pub fn cloned_voice_of(embedding: &[f64]) -> Value {
    let mut m = Map::new();
    m.insert("type".into(), "voice".into());
    m.insert("engine".into(), ENGINE.into());
    m.insert("embedding".into(), Value::array(embedding.iter().map(|&n| Value::Num(n)).collect()));
    Value::object(m)
}

/// The numbers of a voice, if that's what it is, whole (`isClonedVoice`).
pub fn cloned_voice(v: &Value) -> Option<Vec<f64>> {
    let Value::Object(o) = v else { return None };
    let is = |k: &str, want: &str| matches!(o.get(k), Some(Value::Str(s)) if s == want);
    let Some(Value::Array(numbers)) = o.get("embedding") else { return None };
    if !is("type", "voice") || !is("engine", ENGINE) || numbers.len() != VOICE_SIZE {
        return None;
    }
    numbers.iter().map(|n| if let Value::Num(n) = n { n.is_finite().then_some(*n) } else { None }).collect()
}

/// `zonosVoiceOf(cloned, preset)`: the cloned voice's numbers, when there is one, else the preset.
pub fn zonos_voice_of(cloned: &Value, preset: &Value) -> String {
    if let Some(numbers) = cloned_voice(cloned) {
        let bytes: Vec<u8> = numbers.iter().flat_map(|&n| (n as f32).to_le_bytes()).collect();
        return format!("clone:{}", base64::encode(&bytes));
    }
    match preset {
        Value::Str(s) if !s.is_empty() => to_js_string(preset),
        _ => PRESET.to_owned(),
    }
}
