//! Which nodes run in Rust in the browser. Every ported node this build links can; [`ON_THE_PAGE`]
//! lists those whose calls to their host the page doesn't answer yet ([`crate::page_net`]), and
//! the app runs those types itself, as foreign nodes, as it does a custom one.
//!
//! A type leaves the list once its stories, run on its Rust executor behind the page's host, record
//! what the TypeScript one's did (`tests/helpers/coreNode.ts`), and the whole-flow recordings that
//! hold it still replay (docs/agents/plans/RUST_CORE_EVERYWHERE_2026-12-25.md §5).

use latch_core::registry::{Ported, Registry};

/// Ported nodes still run by the app's TypeScript here, by what they wait for.
const ON_THE_PAGE: &[&[&str]] = &[
    // 3d
    &[
        "ambient-light-3d",
        "box-3d",
        "camera-3d",
        "clip-player",
        "collide-3d",
        "cylinder-3d",
        "depth-mesh-3d",
        "directional-light-3d",
        "environment-3d",
        "gltf-loader",
        "gpu-particles",
        "group-3d",
        "heightfield-3d",
        "instances-3d",
        "lathe-3d",
        "line-3d",
        "material-3d",
        "particles-3d",
        "physics-body",
        "physics-world",
        "pick-3d",
        "plane-3d",
        "point-light-3d",
        "point-stream-3d",
        "points-3d",
        "render-3d",
        "scene-3d",
        "sphere-3d",
        "splat-3d",
        "spot-light-3d",
        "text-3d",
        "torus-3d",
        "transform-3d",
    ],
    // ai
    &[
        "depth-estimation",
        "eeg-classify",
        "feature-extraction",
        "image-captioning",
        "image-classification",
        "llm",
        "mediapipe-audio",
        "mediapipe-face",
        "mediapipe-gesture",
        "mediapipe-hand",
        "mediapipe-object",
        "mediapipe-pose",
        "mediapipe-segmentation",
        "object-detection",
        "object-detection-live",
        "object-detection-yolo",
        "retrieve",
        "segment-anything",
        "segment-everything",
        "sentiment-analysis",
        "speech-recognition",
        "text-generation",
        "text-to-image",
        "text-to-speech",
        "text-transformation",
        "vector-memory",
        "vla",
    ],
    // audio
    &[
        "audio-analyzer",
        "audio-bitcrusher",
        "audio-code",
        "audio-compressor",
        "audio-delay",
        "audio-distortion",
        "audio-duck",
        "audio-features",
        "audio-noise",
        "audio-output",
        "audio-player",
        "audio-to-midi",
        "beat-detect",
        "bellows-beatbox",
        "bellows-delay",
        "bellows-dynamics",
        "bellows-eq",
        "bellows-filter",
        "bellows-granular",
        "bellows-instrument",
        "bellows-modulation",
        "bellows-mouth-voice",
        "bellows-reverb",
        "bellows-saturator",
        "bellows-singer",
        "bellows-soundfont",
        "bellows-speak",
        "bellows-spectral",
        "bellows-tuning",
        "bellows-vocal-keys",
        "bellows-workstation",
        "envelope",
        "envelope-visual",
        "filter",
        "gain",
        "key-detect",
        "looper",
        "loudness",
        "mixer",
        "mouth-calibrate",
        "note-pattern",
        "oscillator",
        "panner-3d",
        "parametric-eq",
        "pitch-detect",
        "poly-voice",
        "reverb",
        "sfz-instrument",
        "stem-split",
        "svf-filter",
        "synth",
        "wavetable",
    ],
    // characters
    &[
        "avatar",
        "avatar-face",
        "avatar-motion",
        "avatar-pose",
        "avatar-presence",
        "character-chat",
        "lip-sync",
        "live2d",
        "look-at",
        "reach",
        "speech-actions",
    ],
    // clasp
    &[
        "clasp-bundle",
        "clasp-connection",
        "clasp-emit",
        "clasp-gesture",
        "clasp-get",
        "clasp-set",
        "clasp-stream",
        "clasp-subscribe",
        "clasp-video-receive",
        "clasp-video-send",
    ],
    // conduyt
    &[
        "conduyt-analog-in",
        "conduyt-board",
        "conduyt-datastream",
        "conduyt-dht",
        "conduyt-digital-in",
        "conduyt-digital-out",
        "conduyt-encoder",
        "conduyt-neopixel",
        "conduyt-oled",
        "conduyt-pwm-out",
        "conduyt-servo",
        "conduyt-stepper",
    ],
    // connectivity
    &[
        "ble",
        "ble-characteristic",
        "ble-device",
        "ble-scanner",
        "http-request",
        "midi-clock",
        "midi-file-player",
        "midi-file-recorder",
        "midi-input",
        "midi-output",
        "mqtt",
        "muse-eeg",
        "neosensory-buzz",
        "osc",
        "serial",
        "thermal-printer",
        "websocket",
    ],
    // data
    &["texture-to-data"],
    // debug
    &["console", "equalizer", "graph", "monitor", "oscilloscope"],
    // emulation
    &["emulator"],
    // ffmpeg
    &["ffmpeg-convert", "ffmpeg-extract-frames", "ffmpeg-frames-to-video", "ffmpeg-probe", "ffmpeg-trim"],
    // inputs
    &["audio-input", "file-open", "gamepad", "gamepad-visual", "screen-capture", "stream-deck", "xr-input"],
    // opencv
    &[
        "cv-background-subtraction",
        "cv-blur",
        "cv-canny",
        "cv-contours",
        "cv-corners",
        "cv-grayscale",
        "cv-morphology",
        "cv-optical-flow",
        "cv-threshold",
    ],
    // outputs
    &["dmx-fixture", "dmx-out", "file-save", "main-output", "output-window", "record-audio", "record-video"],
    // projection
    &["corner-pin", "edge-blend", "mesh-warp"],
    // visual
    &[
        "analyze-image",
        "blend",
        "blob-track",
        "blur",
        "color",
        "color-correction",
        "color-ramp",
        "displacement",
        "feedback",
        "frame-delay",
        "gradient-texture",
        "image-fx-chroma-key",
        "image-fx-color-map",
        "image-fx-crop",
        "image-fx-crt",
        "image-fx-dither",
        "image-fx-edges",
        "image-fx-emboss",
        "image-fx-film-grain",
        "image-fx-glitch",
        "image-fx-glow",
        "image-fx-kaleidoscope",
        "image-fx-lens",
        "image-fx-levels",
        "image-fx-luma-key",
        "image-fx-lut",
        "image-fx-mirror",
        "image-fx-normal-map",
        "image-fx-painterly",
        "image-fx-pixel-sort",
        "image-fx-pixelate",
        "image-fx-posterize",
        "image-fx-rgb-shift",
        "image-fx-scanlines",
        "image-fx-threshold",
        "image-fx-tile",
        "image-fx-tilt-shift",
        "image-fx-zoom-blur",
        "image-loader",
        "noise-texture",
        "pixel-at",
        "shader",
        "shape-texture",
        "snapshot",
        "test-pattern",
        "text-overlay",
        "texture-display",
        "tracking-overlay",
        "transform-2d",
        "video-player",
        "webcam",
        "webcam-snapshot",
    ],
];

/// Every ported node in this build.
fn linked() -> impl Iterator<Item = &'static Ported> {
    latch_nodes_pure::ported().chain(latch_net::ported()).chain(latch_gfx::ported()).chain(latch_physics::ported())
}

/// The nodes the browser's core runs itself.
pub fn native() -> impl Iterator<Item = &'static Ported> {
    linked().filter(|p| !ON_THE_PAGE.iter().any(|ids| ids.contains(&p.id)))
}

pub fn registry() -> Registry {
    let mut r = Registry::new();
    r.add_ported(native());
    r
}

/// Every linked node, for running one alone ([`crate::runner`]): how a node still on the list is
/// tried.
pub fn all() -> Registry {
    let mut r = Registry::new();
    r.add_ported(linked());
    r
}

#[cfg(test)]
mod tests {
    use latch_core::registry::Parity;
    use std::collections::HashSet;
    use std::path::Path;

    /// `file` in `native/` holds `text`, or is written with it (`LATCH_WRITE_BROWSER_TYPES=1`).
    fn holds(file: &str, text: &str) {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(file);
        if std::env::var_os("LATCH_WRITE_BROWSER_TYPES").is_some() {
            std::fs::write(&path, text).unwrap();
            return;
        }
        let kept = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(kept == text, "native/{file} is out of date: LATCH_WRITE_BROWSER_TYPES=1 cargo test -p latch-wasm");
    }

    /// `native/browser-types.json` lists what runs in Rust in the browser, so a node moving in or
    /// out of the wasm build shows in review (and in the docs' "runs in Rust" badges).
    #[test]
    fn browser_types_json_lists_what_the_core_runs() {
        let mut ids: Vec<&str> = super::native().map(|p| p.id).collect();
        ids.sort_unstable();
        let lines: Vec<String> = ids.iter().map(|id| format!("  \"{id}\"")).collect();
        holds("browser-types.json", &format!("[\n{}\n]\n", lines.join(",\n")));
    }

    /// `native/parity.json` is each inexact node's tolerance, for `scripts/compare-vectors.mjs`.
    #[test]
    fn parity_json_holds_the_inexact_nodes_tolerances() {
        let mut lines: Vec<String> = super::linked()
            .filter_map(|p| match p.parity {
                Parity::Exact => None,
                Parity::Ulps(n) => Some(format!("  \"{}\": {{ \"ulps\": {n} }}", p.id)),
                Parity::Relative(r) => Some(format!("  \"{}\": {{ \"relative\": {r:e} }}", p.id)),
            })
            .collect();
        lines.sort_unstable();
        holds("parity.json", &format!("{{\n{}\n}}\n", lines.join(",\n")));
    }

    #[test]
    fn the_list_of_what_the_page_runs_names_linked_nodes_once() {
        let linked: HashSet<&str> = super::linked().map(|p| p.id).collect();
        let mut seen = HashSet::new();
        for id in super::ON_THE_PAGE.iter().flat_map(|ids| ids.iter()) {
            assert!(linked.contains(id), "{id} isn't a node of this build");
            assert!(seen.insert(id), "{id} is listed twice");
        }
    }
}
