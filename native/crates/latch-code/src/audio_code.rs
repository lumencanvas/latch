//! Audio Code's engine for a live host's audio graph ([`latch_core::net::AudioScript`]): the
//! user's `process(input, output, params)` in a QuickJS runtime of its own, compiled as
//! services/audio/audioCode.ts's processor compiles it.
//!
//! One difference from the browser: a block may run for at most [`BLOCK_LIMIT`]; past it the code
//! stops with an error, where Chrome's audio thread would hang.
use crate::js;
use latch_core::net::{AudioBlock, AudioScript};
use rquickjs::{Context, Function, Runtime, TypedArray};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Each processor's heap.
const MEMORY_LIMIT: usize = 32 << 20;
/// The longest a block may run.
pub const BLOCK_LIMIT: Duration = Duration::from_millis(50);

/// The processor's `compile` and `process`, in the runtime: `__compile(code)` keeps the user's
/// function and a fresh `state`, `__run(...)` calls it bare with the block's arrays.
const HARNESS: &str = r#"
(() => {
  let fn = null, state = {}
  const outL = new Float32Array(128), outR = new Float32Array(128)
  globalThis.__compile = (code) => {
    fn = null; state = {}
    const make = new Function('"use strict";\n' + code + '\n;return typeof process === "function" ? process : null')
    const f = make()
    if (!f) return 'Define a function process(input, output, params)'
    fn = f
    return null
  }
  globalThis.__run = (inL, inR, n) => {
    outL.fill(0); outR.fill(0)
    const params = { p1: n[0], p2: n[1], p3: n[2], p4: n[3], sampleRate: n[4], time: n[5], frame: n[6], state }
    const f = fn
    f([inL, inR], [outL, outR], params)
    return [outL, outR]
  }
})()
"#;

pub struct QuickJsAudioScript {
    _runtime: Runtime,
    context: Context,
    deadline: Arc<Mutex<Option<Instant>>>,
    ready: bool,
}

impl QuickJsAudioScript {
    pub fn new() -> Option<QuickJsAudioScript> {
        let (runtime, context) = js::runtime(MEMORY_LIMIT).ok()?;
        let deadline = Arc::new(Mutex::new(None::<Instant>));
        let watch = Arc::clone(&deadline);
        runtime.set_interrupt_handler(Some(Box::new(move || {
            watch.lock().map_or(true, |d| d.is_some_and(|d| Instant::now() >= d))
        })));
        context.with(|js| js.eval::<(), _>(HARNESS)).ok()?;
        Some(QuickJsAudioScript { _runtime: runtime, context, deadline, ready: false })
    }

    fn timed<R>(&self, f: impl FnOnce() -> R) -> R {
        if let Ok(mut d) = self.deadline.lock() {
            *d = Some(Instant::now() + BLOCK_LIMIT);
        }
        let r = f();
        if let Ok(mut d) = self.deadline.lock() {
            *d = None;
        }
        r
    }
}

/// What a thrown value says, as `String(err && err.message || err)`.
fn thrown(js: &rquickjs::Ctx<'_>) -> String {
    js::message(&js.catch())
}

impl AudioScript for QuickJsAudioScript {
    fn compile(&mut self, code: &str) -> Option<Result<(), String>> {
        self.ready = false;
        let answer = self.timed(|| {
            self.context.with(|js| {
                let compile: Function = js.globals().get("__compile").ok()?;
                // Empty code: the function and state let go, nothing posted.
                let arg = if code.is_empty() { "" } else { code };
                match compile.call::<_, Option<String>>((arg,)) {
                    _ if code.is_empty() => None,
                    Ok(None) => Some(Ok(())),
                    Ok(Some(e)) => Some(Err(e)),
                    Err(_) => Some(Err(thrown(&js))),
                }
            })
        });
        self.ready = matches!(answer, Some(Ok(())));
        answer
    }

    fn process(&mut self, block: AudioBlock<'_>) -> Result<(), String> {
        if !self.ready {
            block.output.into_iter().for_each(|c| c.fill(0.0));
            return Ok(());
        }
        let AudioBlock { input, output, params, sample_rate, time, frame } = block;
        let result = self.timed(|| {
            self.context.with(|js| -> Result<(), String> {
                let run: Function = js.globals().get("__run").map_err(|_| thrown(&js))?;
                let in_l = TypedArray::<f32>::new(js.clone(), input[0].to_vec()).map_err(|_| thrown(&js))?;
                let in_r = TypedArray::<f32>::new(js.clone(), input[1].to_vec()).map_err(|_| thrown(&js))?;
                let mut n: Vec<f64> = params.iter().map(|&p| f64::from(p)).collect();
                n.extend([f64::from(sample_rate), time, frame as f64]);
                let out: rquickjs::Array = run.call((in_l, in_r, n)).map_err(|_| thrown(&js))?;
                for (j, ch) in output.into_iter().enumerate() {
                    let a: TypedArray<f32> = out.get(j).map_err(|_| thrown(&js))?;
                    let Some(raw) = a.as_raw() else { continue };
                    // SAFETY: the array is alive and nothing runs in the runtime while it's read.
                    let bytes = unsafe { raw.as_ref() };
                    let src = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]));
                    for (o, v) in ch.iter_mut().zip(src) {
                        // NaN to silence, held to ±1, so a mistake can't blast the speakers.
                        *o = if v.is_nan() { 0.0 } else { v.clamp(-1.0, 1.0) };
                    }
                }
                Ok(())
            })
        });
        if result.is_err() {
            self.ready = false;
        }
        result
    }
}

/// The engine a live host's audio graph makes each Audio Code processor with.
pub fn scripts() -> latch_core::net::AudioScripts {
    Arc::new(|| match QuickJsAudioScript::new() {
        Some(s) => Box::new(s) as Box<dyn AudioScript>,
        None => Box::new(Unavailable),
    })
}

/// A runtime that couldn't be made: the code never compiles.
struct Unavailable;

impl AudioScript for Unavailable {
    fn compile(&mut self, code: &str) -> Option<Result<(), String>> {
        (!code.is_empty()).then(|| Err("Audio Code couldn't start".into()))
    }

    fn process(&mut self, block: AudioBlock<'_>) -> Result<(), String> {
        block.output.into_iter().for_each(|c| c.fill(0.0));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(s: &mut QuickJsAudioScript, input: f32, p1: f32) -> Result<[f32; 2], String> {
        let (il, ir) = ([input; 128], [input; 128]);
        let (mut ol, mut or) = ([9.0f32; 128], [9.0f32; 128]);
        s.process(AudioBlock {
            input: [&il, &ir],
            output: [&mut ol, &mut or],
            params: [p1, 0.0, 0.0, 0.0],
            sample_rate: 48000.0,
            time: 0.0,
            frame: 0,
        })?;
        Ok([ol[5], or[5]])
    }

    #[test]
    fn runs_process_as_the_worklet_does() {
        let mut s = QuickJsAudioScript::new().unwrap();
        assert_eq!(
            s.compile("function process(input, output, params) { for (let i = 0; i < 128; i++) { output[0][i] = input[0][i] * params.p1; output[1][i] = 3 } }"),
            Some(Ok(()))
        );
        // Held to ±1.
        assert_eq!(run(&mut s, 0.25, 2.0).unwrap(), [0.5, 1.0]);
        // State lasts between blocks, and is fresh after a compile.
        s.compile("function process(i, o, p) { p.state.n = (p.state.n || 0) + 0.25; o[0].fill(p.state.n) }");
        run(&mut s, 0.0, 0.0).unwrap();
        assert_eq!(run(&mut s, 0.0, 0.0).unwrap(), [0.5, 0.0]);
        assert_eq!(s.compile("const x = 1"), Some(Err("Define a function process(input, output, params)".into())));
        assert!(matches!(s.compile("function process( {"), Some(Err(_))));
        assert_eq!(s.compile(""), None);
        // A throw stops it, posted; then silence.
        s.compile("function process() { throw new Error('boom') }");
        assert_eq!(run(&mut s, 0.0, 0.0), Err("boom".into()));
        assert_eq!(run(&mut s, 0.0, 0.0).unwrap(), [0.0, 0.0]);
        // A runaway block is stopped.
        s.compile("function process() { for (;;) {} }");
        assert!(run(&mut s, 0.0, 0.0).is_err());
    }
}
