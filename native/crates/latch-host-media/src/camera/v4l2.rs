//! Linux's cameras: Video4Linux's devices, listed from `/sys` and opened by FFmpeg's `v4l2` input.

use latch_core::host::CameraDevice;
use std::path::Path;

/// The capture devices under `sys` (`/sys/class/video4linux`), by number, each opened in `dev`. A
/// USB camera has two, its pictures' (`index` 0) and one for what it says about them, which isn't
/// listed. A graphics chip's converters are devices as well, and look the same from here: FFmpeg
/// refuses those.
pub fn cameras(sys: &Path, dev: &Path) -> Vec<CameraDevice> {
    let mut found: Vec<(u32, CameraDevice)> = std::fs::read_dir(sys)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let node = entry.file_name().into_string().ok()?;
            let number = node.strip_prefix("video")?.parse().ok()?;
            let read = |what: &str| std::fs::read_to_string(entry.path().join(what)).ok();
            if read("index").is_some_and(|i| i.trim() != "0") {
                return None;
            }
            let id = dev.join(&node).to_string_lossy().into_owned();
            let name = read("name").map_or_else(|| node.clone(), |n| n.trim().to_owned());
            Some((number, CameraDevice { id, name }))
        })
        .collect();
    found.sort_by_key(|(number, _)| *number);
    found.into_iter().map(|(_, camera)| camera).collect()
}

/// How to ask a camera for `size`, the best way first. The driver takes the nearest size it has. A
/// USB camera's uncompressed pictures fill the wire at sizes past 640 × 480, a few a second, so
/// there its JPEGs are asked for first. Not every driver lets its rate be set.
pub fn ways(device: &str, (w, h): (u32, u32)) -> Vec<Vec<String>> {
    let size = format!("{w}x{h}");
    let way = |more: &[&str]| {
        [&["-f", "v4l2"], more, &["-video_size", &size, "-i", device]].concat().into_iter().map(str::to_owned).collect()
    };
    let jpeg = (w * h > 640 * 480).then(|| way(&["-input_format", "mjpeg", "-framerate", "30"]));
    jpeg.into_iter().chain([way(&["-framerate", "30"]), way(&[])]).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cameras_are_listed_by_number_without_their_metadata() {
        let sys = std::env::temp_dir().join(format!("latch-v4l2-{}", std::process::id()));
        for (node, index, name) in [
            ("video10", "0", "bcm2835-codec-decode"),
            ("video2", "0", "StreamCam: StreamCam"),
            ("video3", "1", "StreamCam: StreamCam"),
            ("video0", "0", "Integrated Camera: Integrated C"),
            ("v4l-subdev0", "0", "ov5647"),
        ] {
            std::fs::create_dir_all(sys.join(node)).unwrap();
            std::fs::write(sys.join(node).join("index"), format!("{index}\n")).unwrap();
            std::fs::write(sys.join(node).join("name"), format!("{name}\n")).unwrap();
        }
        let found = cameras(&sys, Path::new("/dev"));
        std::fs::remove_dir_all(&sys).unwrap();
        let told: Vec<_> = found.iter().map(|c| (c.id.replace('\\', "/"), c.name.as_str())).collect();
        assert_eq!(
            told,
            [
                ("/dev/video0".into(), "Integrated Camera: Integrated C"),
                ("/dev/video2".into(), "StreamCam: StreamCam"),
                ("/dev/video10".into(), "bcm2835-codec-decode"),
            ]
        );
        assert!(cameras(&sys, Path::new("/dev")).is_empty(), "a system with no such folder");
    }

    #[test]
    fn a_large_picture_is_asked_for_as_jpeg_first() {
        let first = |size| ways("/dev/video0", size)[0].join(" ");
        assert_eq!(first((640, 480)), "-f v4l2 -framerate 30 -video_size 640x480 -i /dev/video0");
        assert_eq!(first((1280, 720)), "-f v4l2 -input_format mjpeg -framerate 30 -video_size 1280x720 -i /dev/video0");
        assert_eq!(
            ways("/dev/video0", (1280, 720)).last().unwrap().join(" "),
            "-f v4l2 -video_size 1280x720 -i /dev/video0"
        );
    }
}
