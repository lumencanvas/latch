# Bundling FFmpeg and native video/audio in a Rust desktop host (macOS first; Windows, Linux, Raspberry Pi), late 2026

Scope: how the LATCH Rust host can replace the browser-only media nodes: FFmpeg Convert, Extract Frames, Frames to Video, Probe and Trim (ffmpeg.wasm on the web), Video Player (an HTML video element feeding a texture), Record Video and Record Audio (MediaRecorder), and CLASP Video Send/Receive (WebCodecs). Researched 2026-12-20, about 18 tool calls. Crate versions come from the crates.io API on that date. Licensing statements summarize public documents and are not legal advice.

## 1. Linking vs sidecar: crates, builds, LGPL compliance, codecs

### Takeaway
Use a two-tier design.
- **Sidecar tier:** ship an LGPL-only `ffmpeg`/`ffprobe` executable and drive it with `ffmpeg-sidecar` for the batch nodes (Convert, Extract Frames, Frames to Video, Probe, Trim).
- **In-process tier:** use the dynamically linked LGPL FFmpeg libraries, through `ffmpeg-next` or `rsmpeg`, only where frame-accurate control is needed (Video Player decode, recording).

An LGPL build has no libx264 or libx265. H.264 encoding therefore has to come from a platform encoder (VideoToolbox on macOS, Media Foundation on Windows, VA-API on Linux, V4L2 M2M on Pi 4, nothing on Pi 5) or from OpenH264. Royalty-free codecs (VP8/VP9/AV1/Opus) are the safest defaults to ship everywhere.

### Cited Findings
**FFmpeg LGPL checklist** ([FFmpeg legal](https://ffmpeg.org/legal.html)):
- Build without `--enable-gpl` and without `--enable-nonfree`, and link dynamically (DLLs on Windows).
- Distribute the matching FFmpeg source, whether modified or not, as a tarball or zip on the same server as the binary. Include a diff of your changes and a text file with the configure line.
- Credit FFmpeg under LGPLv2.1 with a source link on every download page, in the About box, and in the EULA.
- Remove any reverse-engineering ban from the EULA.
- Don't obfuscate DLL names; a prefix or suffix is allowed.
- Repeat the steps for every LGPL library compiled in, and make sure no GPL library is used, "notably libx264".

**FFmpeg on patents** ([FFmpeg legal](https://ffmpeg.org/legal.html)):
- The project says it doesn't know whether FFmpeg uses patented algorithms.
- For commercial products, "You might have a problem here".
- "MPEG LA is vigilant and diligent about collecting for MPEG-related technologies."

**ffmpeg-next** ([crates.io](https://crates.io/api/v1/crates/ffmpeg-next); [rust-ffmpeg README](https://github.com/zmwangx/rust-ffmpeg)):
- Latest is 9.1.0 (2026-11-11). It is WTFPL-licensed, edition 2024, and the 9.1.0 publisher changed from zmwangx to AdrianEddy.
- The README says it is "currently in maintenance mode": bug fixes and keeping it compiling against FFmpeg release branches.
- It targets FFmpeg 3.4 through 8.0. New APIs need community PRs, and PRs that change the API are unlikely to be merged.

**ffmpeg-sys-next build features** ([docs.rs features](https://docs.rs/crate/ffmpeg-sys-next/latest/features)):
- It has `static`, `build`, `build-lib-*` and `build-license-gpl`/`-nonfree`/`-version3` features, plus `build-vaapi` and `build-nvenc`. `build` implies `static`.
- So it can compile FFmpeg from source, but that path is static. Static linking pushes you toward LGPL relinking obligations; dynamic linking is the documented easy path.

**rsmpeg** ([crates.io](https://crates.io/api/v1/crates/rsmpeg)):
- Latest is 0.18.0+ffmpeg.8.0 (2025-08-24, the older of the two).
- It has feature flags for FFmpeg 6, 7, 7.1 and 8, with 8 as the default.
- It is a thinner, closer-to-C API ("exposes FFmpeg's power as much as possible").

**ffmpeg-sidecar** ([crates.io](https://crates.io/api/v1/crates/ffmpeg-sidecar); [GitHub](https://github.com/nathanbabcock/ffmpeg-sidecar)):
- Latest is 2.7.1 (2026-11-27), MIT.
- It wraps a standalone `ffmpeg` binary with a `Command`-like builder. It parses stderr into progress, metadata and errors, and moves raw frames over stdin and stdout; named pipes sit behind a feature flag.
- The iterator is blocking; `async-ffmpeg-sidecar` exists for tokio.
- `auto_download()` fetches a binary for Windows, macOS or Linux. The README does not say which builds it downloads or under what license.
- Its own stated downside is binary size ("under 100MB zipped").

**video-rs** ([crates.io](https://crates.io/api/v1/crates/video-rs)): 0.13.0 (2026-11-20), "High-level video toolkit based on ffmpeg". I didn't verify its dependency list.

**BtbN FFmpeg-Builds** ([GitHub](https://github.com/BtbN/FFmpeg-Builds)):
- Variants are `gpl`, `lgpl` and `nonfree`, each with a `-shared` counterpart.
- Auto-builds cover win64, winarm64, linux64 and linuxarm64. There are no macOS builds.
- LGPL builds lack GPL deps, "most prominently libx264 and libx265".

**macOS builds** ([ffmpeg-user 2022 thread](https://www.mail-archive.com/ffmpeg-user@ffmpeg.org/msg32045.html); [Riedl reply](https://www.mail-archive.com/ffmpeg-user@ffmpeg.org/msg32046.html); [Qt: building FFmpeg on macOS](https://doc.qt.io/qt-6/qtmultimedia-building-ffmpeg-macos.html)):
- evermeet.cx is static and x86-only (Rosetta on Apple Silicon); its maintainer said there would be no ARM builds. This is 2022 information.
- Martin Riedl's build server has Intel and Apple Silicon static builds with fewer external codecs.
- I found no license statement for either, so neither can be assumed LGPL-only.
- Qt documents building FFmpeg yourself on macOS for Qt Multimedia, which is the pattern a careful LGPL shipper follows.

**Raspberry Pi 5** ([Raspberry Pi white paper RP-010033](https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-010033-WP-1-H.264%20encoding%20performance%20on%20Raspberry%20Pi%205_series%20computers.pdf)):
- Pi 5 "does not feature a hardware H.264 encoder". Raspberry Pi's own paper uses libx264 in software, and 1080p30 real time is achievable.
- Pi 4's hardware encoder is reached through `h264_v4l2m2m` ([MotionPlus discussion](https://github.com/Motion-Project/motionplus/discussions/69), a forum source).
- Forum reports also say the Pi 5 has no hardware H.264 decode ([Jellyfin forum](https://forum.jellyfin.org/t-raspberry-pi-for-hosting?pid=6519), low-quality source).

**OpenH264 crate** ([openh264-rs](https://github.com/ralfbiedert/openh264-rs)):
- It encodes and decodes, and is BSD-2.
- The default `source` feature compiles the bundled Cisco source. The `libloading` feature loads Cisco's prebuilt binary at runtime.
- Tested on x86_64 Windows, Linux and macOS. aarch64 Linux and macOS are compile-only, not unit-tested. No wasm.

### Inferences
- **Recommended FFmpeg build.** Build FFmpeg 8.x yourself in CI with `--disable-gpl --disable-nonfree` (the defaults) and `--enable-shared`, and publish the configure line and source tarball next to each release. That meets the checklist directly. BtbN `lgpl-shared` builds are a reasonable base for Windows and Linux (x64 and arm64, so Pi 64-bit OS too). macOS needs your own build, Homebrew-style but configured LGPL. Homebrew's bottle is built with GPL options such as x264 and is not redistributable as LGPL; that is my inference and the configure flags should be checked.
- **Codecs available with no GPL code:**
  - FFmpeg's native encoders: AAC, Opus, FLAC, MJPEG, PNG/APNG, ProRes, FFV1.
  - libvpx (VP8/VP9, BSD), libdav1d (AV1 decode, BSD), libsvtav1 (BSD-3 with an AOM patent grant) or librav1e (BSD-2) for AV1 encode, and libopus.
  - Hardware encoders: `h264_videotoolbox`/`hevc_videotoolbox`, `h264_mf`, `h264_vaapi`, `h264_v4l2m2m`.
  - These are standard FFmpeg components, but I did not fetch per-encoder docs this session, so treat the list as a checklist to verify with `ffmpeg -encoders` on the built binary.
- **Sidecar vs linking.** The sidecar is the lowest-risk LGPL path: a separate executable, no ABI coupling, and a crash isolated from the host. It is also exactly how ffmpeg.wasm-style "run a command" nodes behave, so the node semantics port 1:1. Linking pays off only for low-latency frame paths. Doing both means shipping FFmpeg twice unless the `ffmpeg` CLI is itself built `--enable-shared` against the same dylibs; do that, so one set of libav* dylibs serves both.
- **Pi 5 has no hardware H.264 encode or decode.** Its H.264 output must be software: OpenH264, or libx264 if GPL were accepted, which it isn't. Prefer VP8 or MJPEG for real-time streams from a Pi 5. Pi 5 does have a hardware HEVC decoder, according to Raspberry Pi product material I didn't fetch this session (unverified).

### Gaps
- I didn't confirm which builds `ffmpeg-sidecar::auto_download()` fetches per OS or their license. Read its `download.rs` before relying on it, and prefer pinning your own LGPL build URL.
- I didn't confirm current licence statements for the Martin Riedl or evermeet macOS builds.
- No measured sizes for an LGPL shared build per OS. Expect tens of MB; ffmpeg-sidecar says "under 100MB zipped" for full builds.
- I didn't verify which exact `ffmpeg-sys-next` build features produce a dynamic library.

## 2. Patents and licensing for H.264/AAC in a free MIT app

### Takeaway
Copyright (LGPL) and patents are separate problems. Platform encoders and decoders (VideoToolbox, Media Foundation) are commonly treated as covered by the OS vendor's licence. Bundled software H.264 and AAC encoders are not.

Cisco's free OpenH264 patent coverage applies only if the user's machine downloads Cisco's own binary separately, so it cannot be bundled in the installer. A from-source OpenH264 build carries no patent licence. Defaulting to VP8/VP9/AV1 and Opus sidesteps most of this. H.264 and AAC distribution at scale is where to get a lawyer.

### Cited Findings
**Cisco OpenH264 binary conditions** ([OpenH264 binary license](https://www.openh264.org/BINARY_LICENSE.txt)). Cisco's binary is licensed under its MPEG LA AVC licence "at no cost to you" only if all of these hold:
- The binary is downloaded separately to the end user's device and not "integrated into or combined with third party software" before that download.
- Users can enable and disable it.
- The app shows "OpenH264 Video Codec provided by Cisco Systems, Inc."
- The EULA reproduces the licence text.

A binary you compile yourself is not covered; you need your own patent licence or proceed at your own risk.

**Scope of Cisco's coverage:**
- It covers only MPEG LA pool royalties, with no indemnity for patents outside the pool ([IETF rtcweb thread, 2013](https://mailarchive.ietf.org/arch/msg/rtcweb/gRfLY1ybXYCo9Q-9AJuY3dvLGFY/); [Debian copyright file](https://metadata.ftp-master.debian.org/changelogs/main/o/openh264/stable_libopenh264-cisco7.copyright)).
- Firefox downloads the module on demand ([webrtcHacks](https://webrtchacks.com/cisco-openh264/), older).

**Via LA and AVC royalty terms:**
- MPEG LA was acquired by Via Licensing in April 2023, forming Via Licensing Alliance ([Wikipedia: Via-LA](https://www.wikipedia.com/wiki/Via-LA)).
- Historic AVC terms: no royalty on the first 100,000 units a year, then $0.20 a unit, then $0.10 above 5M, with an enterprise cap ([MPEG LA AVC terms summary](https://mpegif.org/avc/AVC_TermsSummary.pdf), older).
- Current fees are on [Via LA's AVC fee page](https://www.via-la.com/licensing-2/avc-h-264/avc-h-264-license-fees), which I didn't read in full.
- Reported 2025–26 change: streaming caps rose from $100,000 to as much as $4.5M a year for the largest platforms ([Tom's Hardware](https://www.tomshardware.com/service-providers/streaming/h264-streaming-license-fees-jump-from-100000-to-4-5-million); [Streaming Media](https://www.streamingmedia.com/Articles/News/Online-Video-News/H.264-Streaming-Fees-What-Changed-Whos-Affected-and-What-It-Means-173935.aspx)). These are secondary reports.

### Inferences
- **macOS H.264 and AAC.** Use VideoToolbox (FFmpeg's `h264_videotoolbox`, or direct `VTCompressionSession`) and AudioToolbox AAC, so the codec implementation is Apple's licensed one. This is common industry practice; whether it fully discharges an app's obligation is a legal question.
- **Windows and Linux.** On Windows use Media Foundation (`h264_mf`; the H.264 MFT ships with Windows). On Linux, VA-API depends on the driver. Some distros strip H.264 from Mesa VA-API for patent reasons, so availability varies.
- **OpenH264 compliant path.** Use openh264-rs with the `libloading` feature, download Cisco's binary on first use (mirroring the web build's fetch-ffmpeg.wasm-on-first-use), and add a toggle plus the attribution string. This conflicts with "the desktop bundles everything", so H.264 software encode is the one codec that can't be bundled under free patent coverage.
- **AAC.** FFmpeg's native AAC encoder is LGPL code but still a patented format (Via LA runs an AAC pool). Prefer Opus in WebM, or use the platform AAC encoder for MP4. Get a lawyer before shipping a bundled software AAC or H.264 encoder.
- **Decoding H.264 with FFmpeg's built-in decoder** is the same patent question in principle. In practice, many free apps (VLC, OBS, Shotcut) ship it without pool licences, but that is risk acceptance, not a licence.

### Gaps
- I couldn't read Via LA's current AVC fee schedule for encoder/decoder "products" (as opposed to streaming), or whether free software distributed below 100k units owes nothing. A lawyer should confirm.
- No primary source found on whether platform-codec use transfers patent coverage to the calling app.

## 3. Native playback (Video Player node)

### Takeaway
On macOS, prefer AVFoundation: `AVPlayer` with `AVPlayerItemVideoOutput`, frames turned into Metal textures through `CVMetalTextureCache`, then imported into wgpu through its Metal HAL. You get hardware decode, A/V sync, rate, loop, seek and audio output for free, with no codec-licence exposure.

On Windows, Linux and Pi, either decode with FFmpeg (in-process `ffmpeg-next`/`rsmpeg`, with hwaccel) and write your own clock and A/V sync into the existing native audio graph, or adopt GStreamer (gstreamer-rs, `playbin` + `appsink`). GStreamer is heavier to bundle but solves sync.

### Cited Findings
**AVFoundation** ([Apple: AVPlayerItemVideoOutput](https://developer.apple.com/documentation/avfoundation/avplayeritemvideooutput.md); [Apple: CVMetalTextureCache](https://developer.apple.com/documentation/corevideo/cvmetaltexturecache-q3j.md); [WWDC22 session 110565](https://developer.apple.com/videos/play/wwdc2022/110565/)):
- `AVPlayerItemVideoOutput` outputs frames from a player item, configured with pixel buffer attributes, and frames are pulled with `copyPixelBuffer(forItemTime:itemTimeForDisplay:)`.
- `CVMetalTextureCache` creates Metal textures from Core Video buffers.
- WWDC22 session 110565 demonstrates this AVPlayer to Metal-texture pipeline.

**Rust reference for the wgpu side** ([vtsampler metal.rs](https://docs.rs/crate/vtsampler/0.1.1/source/src/bridge/metal.rs)): the `vtsampler` crate wraps `CVMetalTextureCache` through `objc2-core-video`, then gets the frames into wgpu textures through wgpu's Metal HAL.

**AVPlayer pitfalls:**
- With `kCVPixelBufferMetalCompatibilityKey`, some 10-bit lossless formats are awkward to turn into Metal textures ([Apple forum 760126](https://developer.apple.com/forums/thread/760126)).
- 10-bit HDR output to a drawable needs an rgba16Float destination ([Apple forum 749889](https://developer.apple.com/forums/thread/749889)).

**GStreamer:**
- GStreamer 1.26.0 shipped 2025-03-11 with official macOS and Windows binaries ([GStreamer 1.26 notes](https://gstreamer.freedesktop.org/releases/1.26)), and 1.28.0 shipped 2026-01-27 ([Debian gst-python NEWS](https://sources.debian.org/src/gst-python1.0/1.28.0-1/NEWS)).
- The gstreamer-rs crate is at 0.25.x, and its README recommends the official binaries ([docs.rs gstreamer 0.25.2](https://docs.rs/crate/gstreamer/0.25.2/source/README.md)).

**video-rs** is at 0.13.0 (Nov 2026) and built on FFmpeg ([crates.io](https://crates.io/api/v1/crates/video-rs)). It is a decode and encode helper, not a player with A/V sync.

### Inferences
- **Per-platform players.** macOS: AVPlayer, using the `objc2-av-foundation`, `objc2-core-video` and `objc2-metal` crates. Windows: Media Foundation `IMFMediaEngine` in frame-server mode, which gives D3D11 textures; wgpu's DX12 backend needs a shared-handle interop step. Linux and Pi: FFmpeg decode.
- **Sync for the FFmpeg path.** Slave video presentation to the native audio graph's clock: audio PTS is the master and video frames are picked per render frame, the way ffplay does it.
- **Format coverage.** The HTML video element in Chrome or Electron plays only H.264/VP8/VP9/AV1 in MP4/WebM. A native FFmpeg player is a superset, so no regression is possible.
- **egui-video** I couldn't verify this session (status unknown).
- **GStreamer bundling** on macOS means shipping GStreamer.framework (LGPL, many plugins) and re-signing every plugin. Its size and signing cost are likely larger than FFmpeg's.

### Gaps
- I didn't fetch the current docs or status for `objc2-av-foundation`, `egui-video`, `playa`, or the gstreamer-rs macOS bundling guide.
- No measured GStreamer.framework size.

## 4. Native recording (Record Video / Record Audio)

### Takeaway
Read wgpu frames back with an async buffer map (or, on macOS, render into IOSurface-backed textures handed to VideoToolbox without a copy), then encode:
- **MP4:** VideoToolbox, Media Foundation or VA-API H.264/HEVC, with platform AAC.
- **WebM:** libvpx VP8/VP9 or SVT-AV1/rav1e, with Opus.

Mux with FFmpeg's libavformat (dynamically linked), or a pure-Rust muxer such as `muxide` or `mp4forge` for MP4. Record Audio is the easy case: Opus/WebM, FLAC or WAV straight from the native audio graph.

### Cited Findings
**Pure-Rust MP4 muxers:**
- `muxide` muxes already-encoded H.264 (Annex B) and AAC (ADTS) into MP4, including fragmented MP4, and is at 0.2.5 ([docs.rs muxide](https://docs.rs/crate/muxide/latest)).
- `mp4forge` 0.8.0 (2026-05-26) added flat and fragmented MP4 mux writing ([mp4forge changelog](https://docs.rs/crate/mp4forge/0.8.0/source/CHANGELOG.md)).
- `mp4e` claims H.264/HEVC/AAC/Opus with fragmented output ([docs.rs mp4e 1.0.5](https://docs.rs/crate/mp4e/1.0.5)).

The hardware and royalty-free encoder availability behind this is covered in §1 (FFmpeg legal, BtbN, Raspberry Pi white paper).

### Inferences
- **Simplest robust path.** Use the in-process libavformat/libavcodec through the same LGPL dylibs as the player. One API covers MP4 and WebM muxing plus every hardware encoder through `-c:v h264_videotoolbox`-style encoder names.
- **Sidecar alternative.** Pipe raw RGBA to `ffmpeg -f rawvideo -pix_fmt rgba -s WxH -r N -i -` over stdin through ffmpeg-sidecar. This works but costs a full-frame copy and pipe bandwidth: 1080p60 RGBA is about 500 MB/s. Fine at 1080p30 on desktops; marginal on a Pi.
- **Muxer choice.** Fragmented MP4 is safer than plain MP4 if the app can crash mid-record, because a plain MP4 written without its final moov box is unplayable. That matches the MediaRecorder behaviour users know from WebM.
- **Pi 5 recording.** It has no hardware encoder, so use VP8 at modest resolution or MJPEG, or OpenH264 downloaded on demand.

### Gaps
- I didn't verify the licences or maturity of `muxide`, `mp4forge` and `mp4e`, or Rust WebM muxers (`webm`, `matroska`).
- No benchmarks for wgpu readback plus encode per platform.

## 5. Network video (CLASP Video Send/Receive) and browser WebCodecs interop

### Takeaway
To interoperate with browser WebCodecs peers, send exactly what WebCodecs emits and accepts:
- one access unit per chunk;
- a key or delta flag;
- the codec string (for example `avc1.42E01F`, `vp8`, `vp09.00.10.08`, `av01.0.04M.08`).

For H.264, use Annex B format: SPS/PPS sit in-band on every keyframe, which suits late joiners on a pub/sub relay. The alternative is the `avc` format, where you also send the avcC `description` out of band.

Native equivalents:
- **H.264:** VideoToolbox, Media Foundation, or OpenH264 (downloaded).
- **VP8/VP9:** libvpx.
- **AV1:** rav1e or SVT-AV1 to encode, dav1d to decode.

### Cited Findings
**H.264 bitstream formats in WebCodecs** ([W3C WebCodecs AVC registration](https://www.w3.org/TR/webcodecs-avc-codec-registration/)):
- The `AvcEncoderConfig.format` is `"avc"` by default, or `"annexb"`.
- annexb puts SPS/PPS periodically in the bitstream, suited to live streaming and mid-stream joins.
- avc keeps them out of band in `decoderConfig.description`, an `AVCDecoderConfigurationRecord`.

**Decoder side** (same spec):
- A decoder with a `description` assumes avc framing; without one, it assumes annexb.
- An annexb key chunk must contain an IDR picture and all its parameter sets.
- Each chunk is one access unit.
- Codec strings start with `avc1.`/`avc3.` plus a 6-character suffix (RFC 6381 §3.4).

The OpenH264 encode/decode support is covered in §1 ([openh264-rs](https://github.com/ralfbiedert/openh264-rs)).

### Inferences
- **Native framing.** VideoToolbox emits AVCC (length-prefixed NALs) with parameter sets in the format description. Convert to Annex B (start codes, with SPS/PPS prepended to IDRs) before sending to a browser peer that expects annexb, or send avcC as `description`. OpenH264 emits Annex B natively.
- **Keyframes.** Force a keyframe on new subscriber join or on request, plus a periodic GOP of about 1–2 s, because late joiners can't decode deltas. A "request keyframe" CLASP event is worth defining.
- **Rust crates.** Decoders: `dav1d` (dav1d-rs bindings) for AV1, `vpx` bindings or libavcodec for VP8/VP9. Encoders: `rav1e` (pure Rust, slower real-time) or SVT-AV1 through libavcodec for AV1. Using libavcodec for all of these through the shared LGPL dylibs keeps one dependency.
- **Default codec.** VP8 is the most universally decodable royalty-free codec across browsers and the Pi. Offer H.264 where platform hardware exists (macOS, Windows, Pi 4) for latency and CPU.

### Gaps
- I didn't fetch the VP8/VP9/AV1 WebCodecs registrations or the dav1d-rs and rav1e crate pages this session, so their versions are unverified.

## 6. macOS code signing and notarization; app size

### Takeaway
Sign every bundled FFmpeg dylib and the sidecar executables individually: Developer ID, `--timestamp`, and `--options runtime` on executables. Sign inside-out, never relying on `--deep`, then sign the app and notarize.

Keep library validation on. It works as long as everything is signed by your team ID, and Apple advises against `disable-library-validation` unless you load third-party plugins. For sidecar binaries, place them in `Contents/MacOS` or `Contents/Helpers`, not `Resources`.

### Cited Findings
- Library validation is on by default under the hardened runtime. References to your own signed dylibs "work just fine" unless you explicitly disable it ([Apple forum 679044](https://developer.apple.com/forums/thread/679044); [Apple forum 656303](https://developer.apple.com/forums/thread/656303)).
- Apple's guidance is not to disable library validation for executables that don't host plugins ([Apple forum 679044](https://developer.apple.com/forums/thread/679044)).
- A crash with "code signature invalid" on `libavcodec.dylib` came from inconsistent nested signatures ([Apple forum 131368](https://developer.apple.com/forums/thread/131368)).
- Dylibs left in `Contents/Resources` caused notarization trouble until they were signed explicitly ([Apple forum 724916](https://developer.apple.com/forums/thread/724916)).
- The hardened-runtime opt-in is needed only for executables, not dylibs ([Apple: resolving common notarization issues](https://developer.apple.com/tutorials/data/documentation/security/resolving-common-notarization-issues.md); [Apple forum 673862](https://developer.apple.com/forums/thread/673862)).
- Use correct `@rpath`/`@executable_path` install names; dangling load-command paths cause Gatekeeper problems ([Apple forum 673862](https://developer.apple.com/forums/thread/673862)).
- Full FFmpeg binaries are "under 100MB zipped" ([ffmpeg-sidecar README](https://github.com/nathanbabcock/ffmpeg-sidecar)).

### Inferences
- **Install names.** Build FFmpeg with `--install-name-dir=@rpath` (or fix with `install_name_tool`) and add `@executable_path/../Frameworks` as an rpath. The sidecar `ffmpeg` should link the same dylibs from `Frameworks`.
- **Size.** A trimmed LGPL build should be much smaller than "full" builds: disable unused filters and devices, and keep only the needed encoders, decoders, muxers and demuxers. Windows and Linux need no notarization, but Windows Authenticode signing of the DLLs and exe avoids SmartScreen friction.

### Gaps
- No measured size for a trimmed LGPL FFmpeg 8 shared build.
- I didn't fetch how Tauri apps document FFmpeg sidecar signing.

## 7. Per-node recommendation and what is impossible

### Takeaway
All nine nodes are achievable natively. Nothing is technically impossible. The hard limits are licensing and patents (bundled H.264/AAC software encoding, GPL x264), plus the Pi 5's lack of an H.264 hardware encoder or decoder.

### Cited Findings
- The x264 exclusion comes from [FFmpeg legal](https://ffmpeg.org/legal.html).
- OpenH264's bundling restriction comes from its [binary license](https://www.openh264.org/BINARY_LICENSE.txt).
- The Pi 5 has no hardware H.264 encoder ([Raspberry Pi white paper](https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-010033-WP-1-H.264%20encoding%20performance%20on%20Raspberry%20Pi%205_series%20computers.pdf)).
- WebCodecs framing rules come from the [W3C AVC registration](https://www.w3.org/TR/webcodecs-avc-codec-registration/).

### Inferences
**Per node:**
- **FFmpeg Convert, Probe, Trim:** ffmpeg-sidecar driving the bundled LGPL `ffmpeg`/`ffprobe`. Use `ffprobe -print_format json` for Probe, and `-ss/-to -c copy` for Trim, falling back to re-encode when the cut is not on a keyframe. The same command strings as the ffmpeg.wasm web nodes work, so flows stay portable. One caveat: the web build's ffmpeg.wasm encoder set differs, so the node should query `-encoders` at runtime.
- **Extract Frames:** sidecar with `-f image2pipe` or rawvideo to stdout, or in-process decode through ffmpeg-next for frame-accurate seeks into textures.
- **Frames to Video:** sidecar with a rawvideo stdin pipe, or in-process encode. Encoder fallback chain: platform H.264, then VP9/AV1 (WebM), then MJPEG.
- **Video Player:** AVPlayer, `CVMetalTextureCache` and wgpu Metal HAL on macOS. FFmpeg decode with hwaccel plus an audio-master clock into the native audio graph elsewhere. GStreamer only if the custom sync proves too costly.
- **Record Video:** wgpu readback (or IOSurface on macOS), platform hardware encoder or libvpx/SVT-AV1, and libavformat or muxide fragmented MP4 / WebM.
- **Record Audio:** native graph, then Opus/WebM through libavcodec (or FLAC/WAV), or platform AAC/M4A on macOS and Windows.
- **CLASP Video Send/Receive:** VideoToolbox/MF/OpenH264(downloaded)/libvpx/dav1d/rav1e, sending Annex B H.264 or VP8/VP9/AV1 chunks with WebCodecs codec strings and key flags, plus keyframe-on-join.

**Impossible or not permitted:**
- Bundling libx264 or libx265 in an LGPL distribution; the GPL would cover the combined distribution.
- Bundling Cisco's OpenH264 binary inside the installer while keeping Cisco's free patent coverage.
- Hardware H.264 encode or decode on a Pi 5; the hardware doesn't exist.
- fdk-aac in any distributed binary (BtbN classes it `nonfree`).
- Everything else is engineering effort, not impossibility.
- **When to involve a lawyer:** before distributing any bundled software H.264/HEVC/AAC encoder or decoder at scale, and to confirm platform-codec coverage.

### Gaps
- No primary source compared how OBS, Shotcut, HandBrake or Kdenlive bundle FFmpeg. All are GPL apps that ship x264, so they aren't LGPL models; Qt Multimedia's documented self-built FFmpeg is the closer precedent.
