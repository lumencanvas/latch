//! ffmpeg-convert/node.ts and logic.ts: a video or sound file in another format, by preset.

use super::{Output, Plan, SOURCE, ext_of, run};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_round, number_to_string};

pub const NODES: &[Ported] = &[Ported::new::<Convert>("ffmpeg-convert").faked_tests("they mock the FFmpeg service")];

#[derive(Default)]
pub struct Convert;

/// `PRESETS`: each preset and its file's extension.
const PRESETS: &[(&str, &str)] = &[("mp4", "mp4"), ("webm", "webm"), ("gif", "gif"), ("mp3", "mp3"), ("wav", "wav")];

/// `convertArgs(preset, input, output, width, fps)`: `width` 0 keeps the size, `fps` 0 the rate
/// (GIF: 12).
pub fn convert_args(preset: &str, input: &str, output: &str, width: f64, fps: f64) -> Vec<String> {
    let w = js_max(0.0, js_round(width));
    let has_w = w != 0.0 && !w.is_nan();
    // Even dimensions, as H.264 and VP8 need: -2 keeps the aspect ratio rounded to an even number.
    let scale: Vec<String> = if has_w { vec![format!("scale={}:-2", number_to_string(w))] } else { vec![] };
    let rate: Vec<String> = if fps > 0.0 { vec![format!("fps={}", number_to_string(fps))] } else { vec![] };
    let vf = |extra: Vec<String>| if extra.is_empty() { vec![] } else { vec!["-vf".to_owned(), extra.join(",")] };
    let list = |a: &[&str]| a.iter().map(|s| (*s).to_owned()).collect::<Vec<String>>();
    let mut args = list(&["-i", input]);
    match preset {
        "mp4" => {
            args.extend(vf([rate, scale, vec!["pad=ceil(iw/2)*2:ceil(ih/2)*2".into()]].concat()));
            args.extend(list(&[
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "23",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-movflags",
                "+faststart",
                output,
            ]));
        }
        "webm" => {
            args.extend(vf([rate, scale].concat()));
            args.extend(list(&[
                "-c:v",
                "libvpx",
                "-b:v",
                "2M",
                "-deadline",
                "realtime",
                "-cpu-used",
                "8",
                "-c:a",
                "libvorbis",
                output,
            ]));
        }
        "gif" => {
            let r = if fps > 0.0 { fps } else { 12.0 };
            let sw = if has_w { w } else { 480.0 };
            let g = format!("fps={},scale={}:-1:flags=lanczos", number_to_string(r), number_to_string(sw));
            // Two passes in one: build a palette from the clip, then map to it.
            args.extend(list(&[
                "-vf",
                &format!("{g},split[a][b];[a]palettegen[p];[b][p]paletteuse"),
                "-loop",
                "0",
                output,
            ]));
        }
        "mp3" => args.extend(list(&["-vn", "-c:a", "libmp3lame", "-q:a", "2", output])),
        _ => args.extend(list(&["-vn", "-c:a", "pcm_s16le", output])),
    }
    args
}

impl Node for Convert {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let asked = ctx.str("preset", "mp4");
        let preset = PRESETS.iter().find(|(p, _)| *p == asked).map_or("mp4", |(p, _)| p);
        let width = ctx.num("width", 0.0);
        let fps = ctx.num("fps", 0.0);
        let key = format!("{preset}|{}|{}", number_to_string(width), number_to_string(fps));
        let out = run(
            ctx,
            key,
            |src| {
                let ext = PRESETS.iter().find(|(p, _)| *p == preset).map_or("mp4", |(_, e)| e);
                let input = format!("in.{}", ext_of(src));
                let output = format!("out.{ext}");
                let args = convert_args(preset, &input, &output, width, fps);
                Plan::new(input, Output::File(output), Some(ext), args)
            },
            &SOURCE,
        )?
        .out;
        Ok(out)
    }
}
