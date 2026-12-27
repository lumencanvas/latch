//! registry/ffmpeg/ffmpeg-frames-to-video/node.ts: a sequence of images made an MP4, from a zip
//! of them (Record Video's PNG sequence, Extract Frames' File, in file-name order) or a list (in
//! list order), on the FFmpeg engine of latch-nodes-pure.

use latch_core::host::Collation;
use latch_core::net::{Media, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_nodes_pure::ffmpeg::{Accept, MAX_INPUT_BYTES, Output, Plan, Read, is_source, run};
use latch_value::Value;
use latch_value::number::number_to_string;

pub const NODES: &[Ported] =
    &[Ported::new::<FramesToVideo>("ffmpeg-frames-to-video").faked_tests("they mock the FFmpeg service")];

#[derive(Default)]
pub struct FramesToVideo;

/// `sequenceArgs(ext, fps)`: an image sequence `f000001.<ext>`… to an MP4.
pub fn sequence_args(ext: &str, fps: f64) -> Vec<String> {
    let rate = number_to_string(if fps > 0.0 { fps } else { 30.0 });
    let pattern = format!("f%06d.{ext}");
    [
        "-framerate",
        &rate,
        "-i",
        &pattern,
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-movflags",
        "+faststart",
        "out.mp4",
    ]
    .iter()
    .map(|s| (*s).to_owned())
    .collect()
}

/// `imageKind(b)`: PNG or JPEG, from the first bytes.
fn image_kind(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        Some("png")
    } else if b.starts_with(&[0xff, 0xd8]) {
        Some("jpg")
    } else {
        None
    }
}

/// `/\.(png|jpe?g)$/i`.
fn is_image(name: &str) -> bool {
    let lower = |n: usize| name.len().checked_sub(n).and_then(|i| name.get(i..)).map(str::to_ascii_lowercase);
    lower(4).is_some_and(|e| e == ".png" || e == ".jpg") || lower(5).is_some_and(|e| e == ".jpeg")
}

/// `sequenceFiles(src)` once it's read: the frames, numbered for FFmpeg, all PNG or all JPEG.
fn sequence_files(read: Read, net: &mut dyn Net, locale: &str) -> Result<Vec<(String, Media)>, String> {
    let images = match read {
        Read::List(images) => images,
        Read::One(bytes) => {
            if !crate::live2d::files::is_zip(&bytes) {
                return Err("Source must be a zip of images (Record Video's PNG sequence) or a list of images".into());
            }
            let mut total = 0.0;
            let entries = crate::zip::unzip_sync(&bytes, &mut |name, size| {
                if !is_image(name) || name.split('/').any(|p| p.starts_with('.') || p == "__MACOSX") {
                    return Ok(false);
                }
                total += size as f64;
                if total > MAX_INPUT_BYTES as f64 {
                    return Err("the frames come to over 512 MB, too big for FFmpeg here".into());
                }
                Ok(true)
            })?;
            // `localeCompare(b, undefined, { numeric: true })`, a stable sort as V8's.
            let names: Vec<&str> = entries.iter().map(|(n, _)| n.as_str()).collect();
            let order = latch_intl::order(Some(net), locale, Collation::Numeric, false, &names);
            let mut data: Vec<Option<Vec<u8>>> = entries.into_iter().map(|(_, d)| Some(d)).collect();
            order.into_iter().filter_map(|i| data[i].take()).map(Media::Bytes).collect()
        }
    };
    let Some(first) = images.first() else { return Err("no PNG or JPEG frames in Source".into()) };
    let Some(kind) = image_kind(first.head()) else { return Err("the frames must be PNG or JPEG images".into()) };
    images
        .into_iter()
        .enumerate()
        .map(|(i, data)| {
            if image_kind(data.head()) != Some(kind) {
                let named = if kind == "png" { "PNG" } else { "JPEG" };
                return Err(format!("frame {} isn't a {named} like the first: use one format", i + 1));
            }
            Ok((format!("f{:06}.{kind}", i + 1), data))
        })
        .collect()
}

/// `usable`: a non-empty list, or a source.
fn usable(v: &Value) -> bool {
    match v {
        Value::Array(a) => !a.is_empty(),
        _ => is_source(v),
    }
}

const FRAMES: Accept = Accept { usable, needs: "connect a zip of frames or a list of images to Frames" };

impl Node for FramesToVideo {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let fps = ctx.num("fps", 30.0);
        let out = run(
            ctx,
            number_to_string(fps),
            |_| Plan {
                args_of: Some(Box::new(move |files: &[(String, Media)]| {
                    sequence_args(if files[0].0.ends_with(".jpg") { "jpg" } else { "png" }, fps)
                })),
                sequence: Some(sequence_files),
                ..Plan::new(String::new(), Output::File("out.mp4".into()), Some("mp4"), Vec::new())
            },
            &FRAMES,
        )?
        .out;
        Ok(out)
    }
}
