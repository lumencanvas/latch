//! ffmpeg-extract-frames/node.ts: still frames out of a video, a list of image URLs and a zip of
//! them.

use super::{Output, Plan, SOURCE, ext_of, run};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, number_to_string};

pub const NODES: &[Ported] =
    &[Ported::new::<ExtractFrames>("ffmpeg-extract-frames").faked_tests("they mock the FFmpeg service")];

/// `MAX_FRAMES`: at most this many frames from one run.
pub const MAX_FRAMES: f64 = 1000.0;

#[derive(Default)]
pub struct ExtractFrames;

/// `extractArgs(input, start, fps, width, max, format)`.
pub fn extract_args(input: &str, start: f64, fps: f64, width: f64, max: f64, format: &str) -> Vec<String> {
    let mut filters = vec![format!("fps={}", number_to_string(if fps > 0.0 { fps } else { 1.0 }))];
    if width > 0.0 {
        filters.push(format!("scale={}:-2", number_to_string(js_round(width))));
    }
    let mut args = Vec::new();
    if start > 0.0 {
        args.extend(["-ss".to_owned(), number_to_string(start)]);
    }
    args.extend(["-i".to_owned(), input.to_owned(), "-vf".to_owned(), filters.join(",")]);
    args.extend(["-frames:v".to_owned(), number_to_string(js_max(1.0, js_min(MAX_FRAMES, js_round(max))))]);
    if format == "jpg" {
        args.extend(["-q:v".to_owned(), "3".to_owned()]);
    }
    args.push(format!("f%05d.{format}"));
    args
}

impl Node for ExtractFrames {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let fps = ctx.num("fps", 1.0);
        let start = ctx.num("start", 0.0);
        let max = ctx.num("max", 100.0);
        let width = ctx.num("width", 0.0);
        let format: &'static str = if ctx.str("format", "png") == "jpg" { "jpg" } else { "png" };
        let n = number_to_string;
        let key = format!("{}|{}|{}|{}|{format}", n(fps), n(start), n(max), n(width));
        let super::Ran { mut out, frames: (list, count), .. } = run(
            ctx,
            key,
            |src| {
                let input = format!("in.{}", ext_of(src));
                let args = extract_args(&input, start, fps, width, max, format);
                Plan::new(input, Output::Frames(format), Some(format), args)
            },
            &SOURCE,
        )?;
        out.insert("frames".into(), list);
        out.insert("count".into(), Value::Num(count as f64));
        Ok(out)
    }
}
