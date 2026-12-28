//! Windows' cameras: DirectShow's video devices, listed and opened by FFmpeg's `dshow` input, which
//! writes both lists to its log. It opens a camera only at a size the camera has, so one of those is
//! chosen here.

use latch_core::host::CameraDevice;
use std::cmp::Reverse;
use std::path::Path;

/// What FFmpeg writes to its log about `input`, asked by `option`.
fn listed(ffmpeg: &Path, option: &str, input: &str) -> String {
    latch_cache::command(ffmpeg)
        .args(["-hide_banner", "-nostdin", "-f", "dshow", option, "true", "-i", input])
        .stdin(std::process::Stdio::null())
        .output()
        .map(|out| String::from_utf8_lossy(&out.stderr).into_owned())
        .unwrap_or_default()
}

/// A line of the log without its `[dshow @ 000001]`.
fn told(line: &str) -> &str {
    line.strip_prefix('[').and_then(|l| l.split_once("] ")).map_or(line, |(_, rest)| rest)
}

pub fn cameras(ffmpeg: &Path) -> Vec<CameraDevice> {
    devices(&listed(ffmpeg, "-list_devices", "dummy"))
}

/// The devices with a picture: `"Name" (video)`, then `  Alternative name "@device_pnp_…"`, which is
/// the device's own whatever others are called.
fn devices(log: &str) -> Vec<CameraDevice> {
    let quoted = |l: &str| Some(l.strip_prefix('"')?.rsplit_once('"')?.0.to_owned());
    let mut found: Vec<CameraDevice> = Vec::new();
    let mut last_films = false;
    for line in log.lines().map(told) {
        if let Some(id) = line.trim_start().strip_prefix("Alternative name ").and_then(quoted) {
            if let Some(camera) = found.last_mut().filter(|_| last_films) {
                camera.id = id;
            }
        } else if let Some(name) = quoted(line) {
            let kinds = line.rsplit_once('(').map_or("", |(_, k)| k.trim_end().trim_end_matches(')'));
            last_films = kinds.split(", ").any(|k| k == "video");
            if last_films {
                found.push(CameraDevice { id: name.clone(), name });
            }
        }
    }
    found
}

/// A way a camera films, as `-list_options` tells it.
#[derive(Debug, Clone, PartialEq)]
struct Mode {
    /// The option that picks its pixels: `-pixel_format yuyv422`, `-vcodec mjpeg`.
    pixels: (&'static str, String),
    least: (u32, u32),
    most: (u32, u32),
    /// Pictures a second, at most.
    rate: f64,
}

/// `  vcodec=mjpeg  min s=640x480 fps=5 max s=640x480 fps=30`, and what may follow of its colours.
fn modes(log: &str) -> Vec<Mode> {
    let size = |s: &str| {
        let (w, h) = s.strip_prefix("s=")?.split_once('x')?;
        Some((w.parse().ok()?, h.parse().ok()?))
    };
    let mode = |line: &str| {
        let mut words = told(line).split_whitespace();
        let (what, of) = words.next()?.split_once('=')?;
        let option = match what {
            "pixel_format" => "-pixel_format",
            "vcodec" => "-vcodec",
            _ => return None,
        };
        let words: Vec<&str> = words.collect();
        let ["min", least, _, "max", most, rate, ..] = words[..] else { return None };
        let rate = rate.strip_prefix("fps=")?.parse().ok()?;
        Some(Mode { pixels: (option, of.to_owned()), least: size(least)?, most: size(most)?, rate })
    };
    log.lines().filter_map(mode).collect()
}

/// The mode to ask for `size` with, and the size to ask it for: the smallest that covers it, or the
/// largest where none does. Of those alike, the smoother (24 a second is smooth), then the one that
/// needs no decoding.
fn choose(modes: &[Mode], (w, h): (u32, u32)) -> Option<(&Mode, (u32, u32))> {
    modes
        .iter()
        .map(|m| (m, (w.clamp(m.least.0, m.most.0.max(m.least.0)), h.clamp(m.least.1, m.most.1.max(m.least.1)))))
        .min_by_key(|(m, (mw, mh))| {
            let area = i64::from(*mw) * i64::from(*mh);
            let covers = *mw >= w && *mh >= h;
            (!covers, if covers { area } else { -area }, Reverse(m.rate.min(24.0) as u32), m.pixels.0 == "-vcodec")
        })
}

/// How to ask camera `id` for `size`, the best way first: the mode chosen, then whatever the camera
/// does unasked.
pub fn ways(ffmpeg: &Path, id: &str, size: (u32, u32)) -> Vec<Vec<String>> {
    let input = format!("video={id}");
    ways_of(&modes(&listed(ffmpeg, "-list_options", &input)), &input, size)
}

fn ways_of(modes: &[Mode], input: &str, size: (u32, u32)) -> Vec<Vec<String>> {
    let way = |more: &[&str]| {
        // Room for a second of pictures, so one that comes while the last is being read isn't lost.
        [&["-f", "dshow", "-rtbufsize", "128M"], more, &["-i", input]].concat().into_iter().map(str::to_owned).collect()
    };
    let chosen =
        choose(modes, size).map(|(m, (w, h))| way(&[m.pixels.0, &m.pixels.1, "-video_size", &format!("{w}x{h}")]));
    chosen.into_iter().chain([way(&[])]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cameras_are_read_from_the_log() {
        let log = r#"[dshow @ 000001f0] "Integrated Camera" (video)
[dshow @ 000001f0]   Alternative name "@device_pnp_\\?\usb#vid_04f2&pid_b6d9&mi_00#6&1a#{65e8773d}\global"
[dshow @ 000001f0] "Capture "HD" (2)" (audio, video)
[dshow @ 000001f0]   Alternative name "@device_sw_{860BB310}\{A3FCE0F5}"
[dshow @ 000001f0] "OBS Virtual Camera" (none)
[dshow @ 000001f0]   Alternative name "@device_sw_{860BB310}\{5C3F}"
[dshow @ 000001f0] "Microphone (Realtek(R) Audio)" (audio)
[dshow @ 000001f0]   Alternative name "@device_cm_{33D9A762}\wave_{8B}"
[in#0 @ 000001f0] Error opening input: Immediate exit requested
"#;
        let found = devices(log);
        let told: Vec<_> = found.iter().map(|c| (c.name.as_str(), &c.id[..12])).collect();
        assert_eq!(told, [("Integrated Camera", "@device_pnp_"), ("Capture \"HD\" (2)", "@device_sw_{")]);
        assert!(devices("ffmpeg: command not found\n").is_empty());
    }

    const MODES: &str = "[dshow @ 01] DirectShow video device options (from video devices)
[dshow @ 01]  Pin \"Capture\" (alternative pin name \"0\")
[dshow @ 01]   pixel_format=yuyv422  min s=640x480 fps=5 max s=640x480 fps=30
[dshow @ 01]   pixel_format=yuyv422  min s=640x480 fps=5 max s=640x480 fps=30 (tv, bt470bg/bt709/unknown, topleft)
[dshow @ 01]   pixel_format=yuyv422  min s=1280x720 fps=5 max s=1280x720 fps=10
[dshow @ 01]   vcodec=mjpeg  min s=640x480 fps=5 max s=640x480 fps=60.0002
[dshow @ 01]   vcodec=mjpeg  min s=1280x720 fps=5 max s=1280x720 fps=60.0002
[dshow @ 01]   unknown compression type 0x3231564E  min s=1x1 fps=1 max s=1x1 fps=1
[dshow @ 01]   ch= 2, bits=16, rate= 44100
";

    #[test]
    fn a_size_the_camera_has_is_asked_for() {
        let modes = modes(MODES);
        assert_eq!(modes.len(), 5);
        let ask = |size| ways_of(&modes, "video=Cam", size)[0].join(" ");
        const START: &str = "-f dshow -rtbufsize 128M";
        assert_eq!(ask((640, 480)), format!("{START} -pixel_format yuyv422 -video_size 640x480 -i video=Cam"));
        // Uncompressed it films ten a second at this size.
        assert_eq!(ask((1280, 720)), format!("{START} -vcodec mjpeg -video_size 1280x720 -i video=Cam"));
        assert_eq!(ask((800, 600)), format!("{START} -vcodec mjpeg -video_size 1280x720 -i video=Cam"));
        assert_eq!(ask((1920, 1080)), format!("{START} -vcodec mjpeg -video_size 1280x720 -i video=Cam"));
        // A camera that says nothing of itself films as it likes.
        assert_eq!(ways_of(&[], "video=Cam", (640, 480)), [["-f", "dshow", "-rtbufsize", "128M", "-i", "video=Cam"]]);
        // One that scales is asked for the size itself.
        let any =
            [Mode { pixels: ("-pixel_format", "nv12".into()), least: (160, 120), most: (1920, 1080), rate: 30.0 }];
        assert_eq!(choose(&any, (640, 480)).unwrap().1, (640, 480));
    }
}
