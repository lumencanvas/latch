//! ffmpeg-trim/node.ts: a video or sound file cut down to a start and end time.

use super::{Output, Plan, SOURCE, ext_of, run};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, number_to_string};

pub const NODES: &[Ported] = &[Ported::new::<Trim>("ffmpeg-trim")];

#[derive(Default)]
pub struct Trim;

/// `trimArgs(input, output, start, end, exact)`.
pub fn trim_args(input: &str, output: &str, start: f64, end: f64, exact: bool) -> Vec<String> {
    let from = number_to_string(js_max(0.0, start));
    let to: Vec<String> = if end > js_max(0.0, start) { vec!["-to".into(), number_to_string(end)] } else { vec![] };
    let list = |a: &[&str]| a.iter().map(|s| (*s).to_owned()).collect::<Vec<String>>();
    if exact {
        [
            list(&["-i", input, "-ss", &from]),
            to,
            list(&["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", output]),
        ]
        .concat()
    } else {
        [list(&["-ss", &from]), to, list(&["-i", input, "-c", "copy", "-avoid_negative_ts", "make_zero", output])]
            .concat()
    }
}

impl Node for Trim {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let start = ctx.num("start", 0.0);
        let end = ctx.num("end", 0.0);
        let exact = ctx.bool("exact", false);
        let key = format!("{}|{}|{exact}", number_to_string(start), number_to_string(end));
        let out = run(
            ctx,
            key,
            |src| {
                let in_ext = ext_of(src);
                // A stream-copy cut keeps the source's format; unknown sources and exact cuts become MP4.
                let ext = if exact || in_ext == "bin" { "mp4" } else { in_ext };
                let input = format!("in.{in_ext}");
                let output = format!("out.{ext}");
                let args = trim_args(&input, &output, start, end, exact);
                Plan::new(input, Output::File(output), Some(ext), args)
            },
            &SOURCE,
        )?
        .out;
        Ok(out)
    }
}
