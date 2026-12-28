//! What a voice reads of a text, in QuickJS: the text cut and cleaned as the app's own speaker does
//! it (`@hackbuild/speak`), and its phonemes as kokoro-js has them, through eSpeak NG.
//!
//! eSpeak NG here is the `phonemizer` package 1.2.1, the one kokoro-js 1.2.1 has inside it: compiled to
//! JavaScript, its dictionaries with it. It's GPL-3.0-or-later, so LATCH (MIT) doesn't include it:
//! it's fetched once the person has agreed to that, checked against its SHA-256 before any of it
//! runs, and runs in QuickJS, which gives it no files and no network.

use rquickjs::function::Func;
use rquickjs::{
    Array, ArrayBuffer, CatchResultExt, CaughtError, Context, Ctx, Function, Module, Object, Promise, Runtime,
    TypedArray,
};
use std::io::Read;

/// eSpeak NG's build, and the SHA-256 npm's own copy has (its source: https://github.com/xenova/phonemizer.js,
/// of https://github.com/espeak-ng/espeak-ng).
pub const ESPEAK: (&str, &str) = (
    "https://cdn.jsdelivr.net/npm/phonemizer@1.2.1/dist/phonemizer.js",
    "193481f474f7c1ea81df3195d18b45df8ef7254dbdccb3f193d60215c4897bec",
);

/// The bundle (`npm run native:bundles`).
const READING: &str = include_str!("reading.js");
/// What the build asks of a page.
const PAGE: &str = include_str!("espeak_page.js");
/// The compiled code's functions have hundreds of locals each.
const STACK: usize = 4 << 20;
/// eSpeak NG's own memory is 16 MB, and grows; its dictionaries are here twice while they unpack.
const MEMORY: usize = 512 << 20;

/// A piece of a text to say in one go.
#[derive(Debug, Clone, PartialEq)]
pub struct Segment {
    /// What's read of it: no emoji, no Markdown.
    pub text: String,
    /// Where it is in the whole text, in UTF-16 units.
    pub start: usize,
    pub end: usize,
    /// Where each word is in the whole text, and when it's said, as a share of the segment's length.
    pub words: Vec<(usize, f64)>,
}

pub struct Reader {
    // The context before its runtime.
    context: Context,
    _runtime: Runtime,
}

/// What `array` holds, until JavaScript runs again.
fn bytes<'a>(array: &'a TypedArray<'_, u8>) -> &'a [u8] {
    // SAFETY: nothing runs in the runtime while the callers read it, so it's neither written nor
    // let go of.
    unsafe { array.as_bytes() }.unwrap_or_default()
}

fn gunzip<'js>(js: Ctx<'js>, packed: TypedArray<'js, u8>) -> rquickjs::Result<ArrayBuffer<'js>> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(bytes(&packed))
        .read_to_end(&mut out)
        .map_err(|_| rquickjs::Exception::throw_message(&js, "its dictionaries don't unpack"))?;
    ArrayBuffer::new(js, out)
}

/// What was thrown, in its own words.
fn said(e: &CaughtError<'_>) -> String {
    match e {
        CaughtError::Exception(e) => e.message().unwrap_or_default(),
        e => e.to_string(),
    }
}

impl Reader {
    pub fn new() -> Result<Reader, String> {
        let failed = |e: rquickjs::Error| format!("Couldn't start QuickJS: {e}");
        let runtime = Runtime::new().map_err(failed)?;
        runtime.set_max_stack_size(STACK);
        runtime.set_memory_limit(MEMORY);
        let context = Context::full(&runtime).map_err(failed)?;
        context.with(|js| js.eval::<(), _>(READING).catch(&js).map_err(|e| said(&e)))?;
        Ok(Reader { context, _runtime: runtime })
    }

    /// Starts eSpeak NG from its build's `source`.
    pub fn start_espeak(&self, source: &str) -> Result<(), String> {
        self.context.with(|js| {
            let start = || -> rquickjs::Result<()> {
                let host = Object::new(js.clone())?;
                host.set("gunzip", Func::from(gunzip))?;
                host.set("utf8", Func::from(|b: TypedArray<'_, u8>| String::from_utf8_lossy(bytes(&b)).into_owned()))?;
                js.globals().set("__latchHost", host)?;
                js.eval::<(), _>(PAGE)?;
                let (module, ran) = Module::declare(js.clone(), "phonemizer", source)?.eval()?;
                ran.finish::<()>()?;
                js.globals().set("__latchEspeak", module.get::<_, Function>("phonemize")?)
            };
            start().catch(&js).map_err(|e| format!("Couldn't start eSpeak NG: {}", said(&e)))
        })
    }

    /// `text` in the pieces it's said in: sentences, the first cut at an early clause so it starts
    /// soon, or with `whole`, sentences whole and up to that many characters.
    pub fn segments(&self, text: &str, whole: Option<u32>) -> Result<Vec<Segment>, String> {
        self.context.with(|js| {
            let cut = || -> rquickjs::Result<Vec<Segment>> {
                let reading: Object = js.globals().get("__latchReading")?;
                let cut: Function = reading.get("segments")?;
                let segments: Array = match whole {
                    Some(most) => cut.call((text, f64::INFINITY, most))?,
                    None => cut.call((text,))?,
                };
                segments
                    .iter::<Object>()
                    .map(|s| {
                        let s = s?;
                        let words = s.get::<_, Vec<Vec<f64>>>("words")?;
                        Ok(Segment {
                            text: s.get("text")?,
                            start: s.get::<_, f64>("start")? as usize,
                            end: s.get::<_, f64>("end")? as usize,
                            words: words.iter().map(|w| (w[0] as usize, w[1])).collect(),
                        })
                    })
                    .collect()
            };
            cut().catch(&js).map_err(|e| said(&e))
        })
    }

    /// Kokoro's phonemes for `text`, as a voice of `language` (`a` US English, `b` UK) says it.
    pub fn kokoro(&self, text: &str, language: &str) -> Result<String, String> {
        self.context.with(|js| {
            let read = || -> rquickjs::Result<String> {
                let reading: Object = js.globals().get("__latchReading")?;
                reading.get::<_, Function>("kokoro")?.call::<_, Promise>((text, language))?.finish()
            };
            read().catch(&js).map_err(|e| format!("eSpeak NG couldn't read the text: {}", said(&e)))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_is_cut_and_cleaned_as_the_apps_speaker_does_it() {
        let r = Reader::new().unwrap();
        let text = "Hello **there** 👋, this is a first clause, and more. A [link](https://a.b) here?";
        let s = r.segments(text, None).unwrap();
        let read: Vec<&str> = s.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(read, ["Hello there , this is a first clause,", "and more.", "A link here?"]);
        // Its places are the text's own, in UTF-16 (the wave is two).
        let units: Vec<u16> = text.encode_utf16().collect();
        let at = |i: usize| String::from_utf16_lossy(&units[i..]);
        assert_eq!((s[0].start, s[2].end), (0, units.len()));
        let begins: Vec<String> = s[2].words.iter().map(|w| at(w.0).chars().take(3).collect()).collect();
        assert_eq!(begins, ["A [", "lin", "her"]);
        assert_eq!(s[2].words[0].1, 0.0);
        assert!(s[2].words.is_sorted_by(|a, b| a.1 < b.1) && s[2].words[2].1 < 1.0);
        // Nothing to say: no pieces.
        assert_eq!(r.segments("🙂🙂", None).unwrap(), []);
        // Sentences whole.
        let whole: Vec<String> = r.segments(text, Some(300)).unwrap().into_iter().map(|s| s.text).collect();
        assert_eq!(whole, ["Hello there , this is a first clause, and more.", "A link here?"]);
    }
}
