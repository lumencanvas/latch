//! ffmpeg-probe/node.ts: what a video or sound file is (length, size, frame rate, codecs), read
//! from the description FFmpeg writes of its input before saying no output was given.

use super::{Output, Plan, SOURCE, ext_of, run};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::jsstr::units;
use latch_value::number::string_to_number;
use latch_value::regexp::RegExp;
use latch_value::{Map, Value};

pub const NODES: &[Ported] = &[Ported::new::<Probe>("ffmpeg-probe").faked_tests("they mock the FFmpeg service")];

#[derive(Default)]
pub struct Probe;

/// `parseProbe(lines)`: the duration (s), size, frame rate and codecs of FFmpeg's first input.
pub fn parse_probe(lines: &[String]) -> Map {
    let text = units(&lines.join("\n"));
    let exec = |pattern: &str, flags: &str| RegExp::new(pattern, flags).expect("a fixed pattern").exec(&text);
    let num = |m: &Option<latch_value::regexp::Exec>, i: usize| {
        m.as_ref().and_then(|m| m.group(&text, i)).map_or(0.0, |g| string_to_number(&g))
    };
    let d = exec(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", "");
    let v = exec(r"Stream #\S+.*?Video:\s*([a-z0-9_]+)[^\n]*?(\d{2,5})x(\d{2,5})", "i");
    let f = exec(r"Stream #\S+.*?Video:[^\n]*?([\d.]+)\s*fps", "i");
    let a = exec(r"Stream #\S+.*?Audio:\s*([a-z0-9_]+)", "i");
    let codec = |m: &Option<latch_value::regexp::Exec>| m.as_ref().and_then(|m| m.group(&text, 1)).unwrap_or_default();
    let mut out = Map::new();
    let duration = if d.is_some() { num(&d, 1) * 3600.0 + num(&d, 2) * 60.0 + num(&d, 3) } else { 0.0 };
    out.insert("duration".into(), Value::Num(duration));
    out.insert("width".into(), Value::Num(num(&v, 2)));
    out.insert("height".into(), Value::Num(num(&v, 3)));
    out.insert("video".into(), Value::Str(codec(&v)));
    out.insert("audio".into(), Value::Str(codec(&a)));
    out.insert("fps".into(), Value::Num(num(&f, 1)));
    out
}

/// The plan's `info`: the description, or why it isn't one.
fn info(log: &[String]) -> Result<Map, String> {
    let info = parse_probe(log);
    let falsy = |k: &str| !info.get(k).is_some_and(Value::truthy);
    if falsy("duration") && falsy("video") && falsy("audio") {
        return Err("not a video or sound file FFmpeg can read".into());
    }
    Ok(info)
}

impl Node for Probe {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let super::Ran { mut out, info, .. } = run(
            ctx,
            "probe".into(),
            |src| {
                let input = format!("in.{}", ext_of(src));
                let args = vec!["-hide_banner".into(), "-i".into(), input.clone()];
                Plan { info: Some(info), ..Plan::new(input, Output::None, None, args) }
            },
            &SOURCE,
        )?;
        let i = info.unwrap_or_default();
        for k in ["duration", "width", "height", "fps"] {
            out.insert(k.into(), i.get(k).cloned().unwrap_or(Value::Num(0.0)));
        }
        for k in ["video", "audio"] {
            out.insert(k.into(), i.get(k).cloned().unwrap_or(Value::from("")));
        }
        for k in ["file", "url", "progress", "busy"] {
            out.shift_remove(k);
        }
        Ok(out)
    }
}
