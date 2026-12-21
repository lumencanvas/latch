# Better libraries and facts for the video/codec blockers in a native Rust desktop host (late 2026)

Scope: re-checks the blockers left by `Native routes for browser only nodes/ffmpeg_media.md`, looking for anything newer or better that removes or shrinks each one. Researched 2026-12-20. Crate versions, dates, licences and download counts come from the crates.io API that day; GitHub stars and push dates from the GitHub API that day. These notes summarize licence and patent documents and are not legal advice.

## 1. H.264 and AAC patents: expiry status as of late 2026, and what that means for bundling

### Takeaway
H.264 is **not** patent-free in late 2026 and won't be soon. The often-quoted "last US patent expires 29 Nov 2027" (US 7,826,532) is contradicted by Via LA's own active list. That list, as tabulated by forum trackers, still holds US patents with expiries running to 2030–2031 (for example US 9,356,620 to 2030-11-26 and US 8,374,237 to 2031-05-22), plus many non-US patents with unknown dates. AAC is still pooled by Via LA too: there is no free tier, and Via LA published a 2026 Q3 patent list.

Nothing here changes the earlier conclusion. A bundled software H.264 or AAC encoder is still a patent question, whatever the code's licence.

### Cited Findings
**The 2027 claim and why it doesn't hold**
- A widely repeated claim says the last US AVC pool patent, US 7,826,532, expires 2027-11-29. Its 20-year term would have ended 2023-09-05, but a patent term adjustment of over 4 years extends it ([web search summary of several sites](https://phpboyscout.uk/an-encoder-on-borrowed-time/)).
- An Aug 2026 blog post on an LGPL FFmpeg wasm build says it ships an OpenH264 encoder "on sufferance" until 2027-11-29. It also notes that Cisco's royalty cover doesn't apply to its own from-source build ([phpboyscout, 2026-08-28](https://phpboyscout.uk/an-encoder-on-borrowed-time/)).
- A July 2026 correction on joho-todai.com reportedly says the Google Patents date for US 7,826,532 is only an estimate, not definitive. I couldn't fetch the page (403); this comes from a search snippet ([joho-todai](https://joho-todai.com/en/mpeg-4-visual-patents-expire/)).
- Wikipedia says one US patent in the H.264 pool, granted in 2016, "lasts at least until November 2030": US 9,356,620 (Baese et al.), with a 2001-09-14 priority date and a 2,998-day term extension ([Wikipedia: Advanced Video Coding](https://en.wikipedia.org/wiki/Advanced_Video_Coding)).

**Doom9 tracker thread** ([Doom9 thread 184869](https://forum.doom9.org/showthread.php?t=184869)). Forum users re-tabulate each Via LA AVC attachment.
- The November 2025 list runs to US 8,290,046 with expiry 2031-07-05. It still includes US 9,356,620 (Siemens, 2030-11-26).
- In a post dated 11 Nov 2026, a user lists only patents with priority on or before 2005-03-01. Even that subset runs from US 7,630,435 (2027-02-11) to US 8,374,237 (Dolby, 2031-05-22).
- Posters note many entries (Dolby, Fraunhofer, Panasonic) in MX, MY, TW, IL and other countries have unknown expiry dates.
- One poster notes the list includes SVC/MVC extension patents, so base-profile-only essentiality may end sooner. Nobody in the thread analyzes which patents are essential to Constrained Baseline.

**Via LA AVC terms** ([Via LA AVC/H.264](https://www.via-la.com/licensing-2/avc-h-264/))
- The current active patent attachment is dated 1 Nov 2026 (`Final-Nov.-1-2026-AVC-Active-Attachment-1.pdf`).
- Product royalties: the first 100,000 units a year are $0.00, then $0.20 a unit, then $0.10 a unit above 5M. The enterprise cap has been $9.75M a year since 2017.
- A "unit" is a decoder, an encoder, or one of each.
- Separately, in Feb 2026 Via LA announced a new streaming licence scheme for H.264 v4+ that changes terms for new licensees after Jan 2026 ([Wikipedia: AVC](https://en.wikipedia.org/wiki/Advanced_Video_Coding)).

**MPEG-4 Part 2 for contrast:** Via LA's MPEG-4 Visual pool is now fully expired. Its last patent ran out in July 2026, freeing DivX/Xvid-class codecs ([TechTimes, 2026-07-19](https://www.techtimes.com/articles/320983/20260719/last-mpeg-4-visual-patent-expires-today-freeing-divx-xvid-globally.htm)).

**Via LA AAC** ([Via LA AAC](https://www.via-la.com/licensing-2/aac/))
- The licence covers AAC-LC, HE-AAC, HE-AACv2, xHE-AAC, MPEG-D DRC and the LD/ELD variants.
- Fees fall on encoder and decoder products: $0.98 a unit for units 1–500,000, falling to $0.10 above 75M. **No free tier is listed.** There is a one-time $15,000 initial fee, or $1,000 for small entities. Bitstream distribution has no fee.
- A current patent list is published: [26Q3 AAC patent list PDF](https://www.via-la.com/wp-content/uploads/2026/09/26Q3-AAC-Patent-List-website.pdf).
- In Dec 2026 Via launched a combined MPEG Audio pool (AAC plus MPEG-H 3D Audio). The existing AAC programme remains available ([audioXpress](https://audioxpress.com/news/via-licensing-alliance-launches-mpeg-audio-patent-pool-combining-aac-and-mpeg-h-3d-audio)).

### Inferences
- **Don't plan on H.264 being free in the product's lifetime horizon.** US 7,826,532 expiring in Nov 2027 removes one high-profile patent, not the pool. Via LA still lists US patents to about 2031 and foreign patents with unknown dates.
- **Bundling rules for H.264 are unchanged:**
  - Use the OS codecs (VideoToolbox, Media Foundation, VA-API/V4L2).
  - Or download Cisco's OpenH264 binary on first use.
  - Bundling any software H.264 encoder or decoder (FFmpeg's native decoder, a pure-Rust one, or a self-built OpenH264) is risk acceptance.
- **Why the 100k free tier probably doesn't help.** Via LA's 100,000 free units a year apply per licensee legal entity, and you only get them by signing the licence. That would be a formal step for a free MIT app, and downloads would count as units. This is my reading; a lawyer should confirm.
- **AAC has no free tier.** Opus in WebM (or MP4) stays the bundled audio default. For AAC/M4A, use AudioToolbox on macOS and Media Foundation on Windows.

### Gaps
- I didn't open Via LA's Nov 2026 AVC active attachment PDF or the 26Q3 AAC PDF myself. The AVC expiry dates come from forum re-tabulations of those PDFs (doom9) and from Wikipedia.
- I found no primary analysis of which still-active patents are essential to Constrained Baseline encoding only, which is the profile OpenH264 and WebRTC use.
- I found no AAC-LC expiry analysis. AAC-LC dates from 1997, so many of its core patents are likely expired, but Via LA still licenses the pool. This is unverified.

## 2. Pure-Rust or permissive H.264 encoders/decoders, AV1/VP9 instead, and browser WebCodecs coverage

### Takeaway
**New in 2026: pure-Rust H.264 codecs now exist.**
- `rusty_h264` (BSD-2) does both encode and decode, and claims bit-exact conformance.
- `rust_h264` (MIT/Apache) decodes.
- `less-avc` (MIT/Apache) is a lossless, intra-only encoder.

They remove the C/FFmpeg dependency and any copyleft. **They do not remove the patent issue,** which attaches to the format, not the code. All are months old.

For a royalty-free path, the browser side is now good:
- WebCodecs ships in Chrome/Edge 94+, Firefox desktop 130+ and Safari 26+.
- VP9 is the safest cross-browser royalty-free codec.
- AV1 decode is over 90% but hardware-dependent on Safari.
- Firefox for Android still lacks WebCodecs.

So H.264 can be avoided for CLASP peers on current browsers, with H.264 kept only as an OS-codec option.

### Cited Findings
**rusty_h264** ([crates.io](https://crates.io/crates/rusty_h264); [GitHub](https://github.com/remade-with-rust/rusty_h264))
- Version 0.19.0 (2026-12-20), first published 2026-06-27, 27 releases, BSD-2-Clause, 17 GitHub stars.
- It claims a `#![forbid(unsafe_code)]` core with SIMD in a separate crate.
- Decoder claims: Baseline plus B-slices plus most of High, CABAC, interlaced, High 10. It says 130 of 135 JVT conformance streams match their reference MD5 (the 5 it refuses use FMO or SP/SI), and that it is fuzzed.
- The encoder is described as "bit-exact under ffmpeg across the QP range".
- These are the author's claims; I didn't verify them.

**rust_h264** ([crates.io](https://crates.io/crates/rust_h264)): 0.6.1 (2026-11-03), first published 2026-04-05, MIT OR Apache-2.0, decoder only, 11 stars. Its sibling `rust_h265` (0.4.1) is a pure-Rust HEVC decoder with about 1.1M downloads.

**less-avc** ([GitHub](https://github.com/strawlab/less-avc); [crates.io](https://crates.io/crates/less-avc))
- 0.1.6 (2026-12-07), MIT/Apache-2.0, pure Rust, no `unsafe`.
- Lossless, all-intra (PCM) encoding only. Files are huge, which suits archival or scientific use, not streaming.
- RGB 4:4:4 output needs High 4:4:4 Predictive, which "openh264, web browsers and most hardware decoders do not" support.

**OpenH264 bindings**
- `openh264` 0.9.10 (2026-11-10), BSD-2, about 2.2M downloads ([crates.io](https://crates.io/crates/openh264)).
- `shiguredo_openh264` 2026.2.0 (Apache-2.0) always dlopens/LoadLibraryW's a user-supplied Cisco OpenH264 library. No build-time link is needed, which fits the download-on-first-use model ([GitHub](https://github.com/shiguredo/openh264-rs)).

**Cisco OpenH264 2.7.0** (released 2026-10-22, [release notes](https://github.com/cisco/openh264/releases))
- Cisco-signed binaries cover mac-arm64, mac-x64, linux64, linux32, linux-arm, **linux-arm64**, win32, win64 and win-arm64. So a Pi 5 on 64-bit OS can use the Cisco binary.
- The binaries are distributed under the [binary licence](http://www.openh264.org/BINARY_LICENSE.txt).

**WebCodecs coverage** ([caniuse WebCodecs](https://caniuse.com/webcodecs); usage data labelled Nov 2026):

| Browser | WebCodecs support |
|---|---|
| Chrome / Edge | 94+ |
| Firefox desktop | 130+ |
| Firefox for Android | Not supported |
| Safari macOS / iOS | 26.0+ full; 16.4–18.7 partial |

**Codec guidance from MDN** ([MDN: WebCodecs codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)):
- VP9 in WebM is "widely supported across modern browsers, with coverage comparable to or exceeding H.264".
- AV1 "decode support is now over 90% coverage globally"; AV1 encode is "strong across desktop browsers but limited on Safari and on Android".
- Opus encode support is about 96%. AAC encode is unsupported in Firefox and on desktop Linux.
- MDN recommends probing with `isConfigSupported()` from best to worst.

**AV1 on Safari:** it is listed as partial and hardware-dependent. Older Apple silicon (M1/M2), Intel Macs and pre-iPhone-15-Pro devices reportedly can't play AV1 ([caniuse AV1](https://caniuse.com/av1); [secondary guide](https://www.testmuai.com/learning-hub/av1-browser-support/)).

**Pure-Rust VP8 and Opus**
- `vp8-decoder` 0.1.3 (Nov 2026) is a pure-Rust VP8 decoder tested on the WebM conformance vectors, licensed (MIT OR Apache-2.0) AND BSD-3-Clause. It is brand new, with 0 stars.
- `rusty-opus` 1.2.1 is a pure-Rust Opus encoder and decoder, BSD-3-Clause, first published 2026-07-29.
- Source for both: [crates.io API](https://crates.io/crates/vp8-decoder).

**AV1 crates**
- `rav1e` 0.8.1 (BSD-2, 2025-06-16): pure-Rust AV1 encoder.
- `dav1d` 0.12.1 (MIT bindings, 2026-11-28).
- `rav1d` 1.1.0 (BSD-2): Rust port of dav1d.
- **Avoid `rav1d-safe`:** it is licensed AGPL-3.0 or commercial.
- Source: [crates.io](https://crates.io/crates/rav1e).

### Inferences
- **What the pure-Rust H.264 crates change.** They help where they let LATCH drop FFmpeg for H.264 decode, for example parsing WebCodecs-style chunks from CLASP peers. On patents they are exactly as exposed as FFmpeg's native decoder. Treat them as interesting but unproven: both are under a year old and single-vendor.
- **Default CLASP codec.** Use VP9 (or VP8 for lowest CPU) with Opus. Offer AV1 where both ends report support. Use H.264 only through OS encoders or decoders, or downloaded Cisco OpenH264.
- **Browser fallback.** Firefox for Android has no WebCodecs, so those peers need a fallback such as MJPEG over CLASP.

### Gaps
- No independent benchmark or review of `rusty_h264`, `rust_h264` or `vp8-decoder`.
- No per-codec caniuse table for WebCodecs VP9 encode on Safari 26. MDN gives only aggregate percentages.

## 3. Software H.264 (or VP8/AV1) encode on Raspberry Pi 5

### Takeaway
Nothing new removes this blocker.
- The Pi 5 still has no hardware H.264 encoder or decoder. Its only hardware video block is an HEVC decoder.
- The only published real-time figure is Raspberry Pi's own: libx264 at 1080p30 using about 60% CPU. libx264 is GPL, so LATCH can't ship it.
- The Cisco OpenH264 linux-arm64 binary is the licence-clean H.264 route; libvpx VP8 is the royalty-free one.
- I found no Pi 5 benchmarks for OpenH264, libvpx or SVT-AV1. Measure them on device.

### Cited Findings
- Pi 5 "does not feature a hardware H.264 encoder". libx264 in software achieves 1080p30 in real time "using as little as 60% of CPU capacity", and can't go below about 240 kb/s ([Raspberry Pi white paper RP-010033](https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-010033-WP-1-H.264%20encoding%20performance%20on%20Raspberry%20Pi%205_series%20computers.pdf)).
- The H.264 decoder was dropped from BCM2712 and only an HEVC hardware decoder remains ([Jeff Geerling](https://www.jeffgeerling.com/blog/2024/can-raspberry-pi-5-handle-4k/); [LibreELEC wiki](https://wiki.libreelec.tv/hardware/raspberry-pi)). It is exposed through the V4L2 stateless rpivid driver ([kernel patchwork](https://patchwork.kernel.org/project/linux-media/cover/20250206-media-rpi-hevc-dec-v2-0-69353c8805b2@raspberrypi.com)).
- Cisco ships `libopenh264-2.7.0-linux-arm64.8.so` ([OpenH264 releases](https://github.com/cisco/openh264/releases)).
- Both `shiguredo_v4l2` and `shiguredo_libcamera` exist (Apache-2.0) for Pi camera and V4L2 access ([crates.io](https://crates.io/crates/shiguredo_libcamera)).

### Inferences
- **OpenH264 on the Pi 5.** OpenH264 is a Constrained Baseline encoder. It is generally faster per pixel than x264's default presets but less efficient, so 720p30 or better is plausible on 4×A76, but that is unmeasured.
- **VP8 on the Pi 5.** libvpx VP8 realtime (`--cpu-used` high, `--deadline realtime`) is the most likely royalty-free real-time option at 720p.
- **AV1 on the Pi 5.** Real-time AV1 at 1080p is unlikely: SVT-AV1 at high presets is the only candidate, and no Pi data was found.
- **Hardware decode on the Pi 5.** Playback there can lean on the HEVC hardware decoder for HEVC files. H.264, VP9 and AV1 playback are CPU decode (dav1d is well NEON-optimized).

### Gaps
- No measured Pi 5 fps for OpenH264, libvpx VP8/VP9, SVT-AV1 or rav1e. This needs an on-device benchmark.

## 4. Trustworthy LGPL FFmpeg builds for macOS arm64, and build recipes (vcpkg, etc.)

### Takeaway
There is still no reputable, widely used prebuilt LGPL macOS FFmpeg.
- FFmpeg-Builds (formerly BtbN, 12k stars) still has no macOS target. It ships LGPL shared builds of FFmpeg 8.1 and **9.1** for win64, winarm64, linux64 and linuxarm64.
- About seven new macOS-arm64 LGPL build repos appeared in 2026, but every one has 0 stars. They are useful recipes, not trusted binaries.

**The best maintained recipe is vcpkg:**
- Its `ffmpeg` port is at FFmpeg 9.1 and has a community `arm64-osx-dynamic` triplet.
- GPL and nonfree are opt-in features, and VideoToolbox/AudioToolbox are enabled on Darwin.
- Mach-O rpaths are rewritten to `@loader_path` by default.

`cargo-vcpkg` is stale (last release 2022), so drive vcpkg from CI directly.

### Cited Findings
**FFmpeg-Builds** ([GitHub](https://github.com/FFmpeg-Builds/FFmpeg-Builds); [latest release](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases))
- The latest release (2026-12-20) includes `ffmpeg-n9.1-latest-{linux64,linuxarm64}-lgpl-shared-9.1.tar.xz` and `{win64,winarm64}-lgpl-shared-9.1.zip`, plus the n8.1 equivalents.
- The README targets only win(arm)64 and linux(arm)64. The `lgpl` variant lacks "libx264 and libx265".
- FFmpeg tags `n9.0`–`n9.0.3` and `n9.1` exist; `n9.2-dev` is current ([FFmpeg tags](https://github.com/FFmpeg/FFmpeg/tags)).

**New 2026 macOS arm64 LGPL build repos** (stars and push dates from the GitHub API). They are useful as scripts to audit or fork, not as a trusted upstream.

| Repo | Stars | Last push | What it offers |
|---|---|---|---|
| [AxonPod/ffmpeg-lgpl](https://github.com/AxonPod/ffmpeg-lgpl) | 0 | 2026-11-01 | FFmpeg 8.1 shared, LGPL-2.1+, macOS/Linux/Windows, hash-pinned scripts |
| [luckyneko/ffmpeg-prebuilt](https://github.com/luckyneko/ffmpeg-prebuilt) | 0 | 2026-08-31 | Builds to a "declared licence tier and verified against it" |
| [creer-inc/ffmpeg-macos-lgpl](https://github.com/creer-inc/ffmpeg-macos-lgpl) | 0 | 2026-12-14 | macOS 13+ |
| [little-fort/ffmpeg-build](https://github.com/little-fort/ffmpeg-build) | 0 | 2026-12-07 | Needs macOS 15+ |
| [hehehai/actnow-ffmpeg](https://github.com/hehehai/actnow-ffmpeg) | 0 | 2026-11-22 | FFmpeg 8.1.3 arm64 shared, with corresponding source and SHA-256 manifest |
| [ispysoftware/agentdvr-ffmpeg-build](https://github.com/ispysoftware/agentdvr-ffmpeg-build) | 0 | 2026-12-09 | FFmpeg 9.0.2 macOS arm64 LGPL, `@rpath` install names |

**vcpkg ffmpeg port** ([vcpkg.json](https://github.com/microsoft/vcpkg/blob/master/ports/ffmpeg/vcpkg.json))
- Version 9.1, port-version 3. Default features are avcodec, avdevice, avfilter, avformat, swresample and swscale.
- GPL is opt-in: `gpl`, `x264`, `x265`, `rubberband`, `dvdvideo`. Nonfree is opt-in: `nonfree`, `fdk-aac`, `openssl`.
- LGPL-compatible features include `vpx`, `dav1d`, `aom`, `opus`, `svt-av1` and `openh264`, plus an aggregate `all`.

**vcpkg portfile** ([portfile.cmake](https://github.com/microsoft/vcpkg/blob/master/ports/ffmpeg/portfile.cmake)): on Darwin it adds `--enable-audiotoolbox --enable-videotoolbox --enable-avfoundation`, and it uses `--disable-static --enable-shared` for dynamic triplets.

**vcpkg triplets and rpaths**
- `arm64-osx-dynamic.cmake` exists in `triplets/community` ([vcpkg triplets](https://github.com/microsoft/vcpkg/tree/master/triplets/community)).
- vcpkg runs `z_vcpkg_fixup_macho_rpath_in_dir()` by default on macOS, rewriting rpaths to `@loader_path`-relative ([ports.cmake / z_vcpkg_fixup_rpath_macho.cmake](https://github.com/microsoft/vcpkg/blob/master/scripts/cmake/z_vcpkg_fixup_rpath_macho.cmake)).

**cargo-vcpkg** 0.1.7, last updated 2022-11-11, and the `vcpkg` crate 0.2.15, last updated 2021-06-19 ([crates.io](https://crates.io/crates/cargo-vcpkg)).

### Inferences
**Recommended recipe.** Run vcpkg in CI (`vcpkg install ffmpeg[core,avcodec,avformat,swscale,swresample,avfilter,vpx,dav1d,opus,svt-av1]:arm64-osx-dynamic`), then:
- Point `ffmpeg-sys-*` at the result through `PKG_CONFIG_PATH` (or an `FFMPEG_DIR`-style environment variable).
- Copy the dylibs into `Contents/Frameworks`.
- Codesign each one with your Developer ID. Signing is a post-step; vcpkg doesn't sign.

The result is "signed-ready": shared libraries with relative rpaths and no GPL. Verify with `ffmpeg -L`/`-buildconf` and `otool -L`.

**OpenH264 caution.** Leave vcpkg's `openh264` feature off. It links a from-source OpenH264, which carries no Cisco patent cover. Load Cisco's binary at runtime through openh264-rs or shiguredo instead.

**Hardened runtime and Cisco's dylib.** A Cisco-signed `libopenh264` loaded into a hardened-runtime app fails library validation, because it was signed by a different team. You would need the `disable-library-validation` entitlement, or load it in a separate helper process, the way Firefox's GMP plugin process does. This is my inference from Apple's library-validation rules (see the earlier note's Apple forum 679044); I didn't verify it against Cisco's binary.

### Gaps
- I didn't audit any of the 0-star macOS repos' configure lines.
- I didn't test whether vcpkg's `arm64-osx-dynamic` ffmpeg build succeeds cleanly on the current port; it is a community triplet, so it is not CI-guaranteed by Microsoft.

## 5. Rust FFmpeg bindings better maintained than ffmpeg-next

### Takeaway
ffmpeg-next is less dead than its README says: it published 9.1.0 on 2026-11-11, and its CI tests FFmpeg 9.1 as of 2026-11-30. `video-rs` and `ez-ffmpeg` both build on it.

| Crate | Wraps | FFmpeg support | Release status | Notes |
|---|---|---|---|---|
| `ffmpeg-the-third` | Own safe API | 5.1–9.0 | 6.0.0, 2026-08-09 | Maintained fork; best documented FFmpeg 9 support |
| `rsmpeg` | Thin layer | Up to 8.0 | Last release 2025-08 | Repo active Dec 2026, 883 stars |
| `ez-ffmpeg` | ffmpeg-next | 7.1–8.x per README | 0.20.1 | Highest-level API, but pulls in a large dependency tree |
| `video-rs` | ffmpeg-next (pinned) | Via ffmpeg-next | 0.13.0 | Simple decode/encode helper |

There is no clear winner over ffmpeg-next. For a safe API, ffmpeg-the-third is the strongest pick; for C-level control, rsmpeg.

### Cited Findings
**ffmpeg-next**
- 9.1.0, 2026-11-11, WTFPL, about 3M downloads ([crates.io](https://crates.io/crates/ffmpeg-next)).
- The README still says "maintenance mode" and "3.4 til 8.0" ([README](https://github.com/zmwangx/rust-ffmpeg)).
- Commits: "CI: test FFmpeg 9.1 via docker image" (2026-11-30), plus Dec 2026 fixes. The unreleased CHANGELOG says Send soundness was fixed by replacing `Rc` with `Arc` ([commits](https://github.com/zmwangx/rust-ffmpeg/commits)).

**ffmpeg-the-third:** 6.0.0+ffmpeg-9.0 (2026-08-09), WTFPL. "Currently supported FFmpeg versions: 5.1 - 9.0". It welcomes PRs, unlike ffmpeg-next ([GitHub](https://github.com/shssoichiro/ffmpeg-the-third)).

**rsmpeg:** 0.18.0+ffmpeg.8.0 (2025-08-24), MIT, 883 stars. Its last commit was 2026-12-11, so it is maintained but unreleased for 16 months ([GitHub](https://github.com/larksuite/rsmpeg)).

**ez-ffmpeg**
- 0.20.1 (2026-12-10), MIT/Apache/MPL ([crates.io](https://crates.io/crates/ez-ffmpeg)).
- It depends on `ffmpeg-next ~9.1.0` and `ffmpeg-sys-next ~9.1.1`, plus wgpu 26, quinn, reqwest, rml_rtmp and others.
- Its README says it links "FFmpeg 7.1–8.x; they carry no FFmpeg 9 support". That conflicts with the dependency versions, and the README may be stale ([README](https://github.com/YeautyYE/ez-ffmpeg)).

**video-rs:** 0.13.0 (2026-11-20), MIT/Apache, depends on `ffmpeg-next =9.1.0` ([crates.io](https://crates.io/crates/video-rs)).

**ac-ffmpeg:** 0.19.0 (2025-05-16), MIT ([crates.io](https://crates.io/crates/ac-ffmpeg)).

### Inferences
- **Pick by API style.** ffmpeg-the-third for a safe API with FFmpeg 9.0 support and active maintenance; ffmpeg-next is fine and now tracks 9.1. rsmpeg if you want near-C control and accept unreleased git dependencies.
- **ez-ffmpeg isn't a fit.** Its dependency tree (wgpu 26, which may clash with the host's wgpu, plus networking stacks) makes it a poor fit for a host that already owns wgpu.
- **Pin a version.** Pin the FFmpeg version (8.1 or 9.1) to match whichever binding you choose.

### Gaps
- I didn't confirm whether ffmpeg-the-third has a 9.1-supporting release yet; 6.0.0 says 9.0.

## 6. Pure-Rust MP4/WebM muxers and demuxers

### Takeaway
The pure-Rust MP4 side is now strong:
- `shiguredo_mp4`: Apache-2.0, zero dependencies, sans-I/O, no_std, no unsafe. It muxes and demuxes MP4 and fMP4 with AAC, Opus, FLAC, VP8, VP9, AV1, H.264 and HEVC.
- `mp4-atom` (kixelated/MoQ): MIT/Apache box encoder and decoder.
- `muxide` 0.5: MIT/Apache, a recording-oriented muxer.
- `re_mp4` (Rerun) for parsing.

WebM writing is thinner:
- `webm-iterable`/`ebml-iterable` (MIT) can write.
- `mkv-element` (MIT) reads and writes.
- `matroska-demuxer` (Zlib/MIT/Apache) demuxes.
- `webm` wraps the C++ libwebm (MPL-2.0).

Symphonia (MPL-2.0) remains the audio demux and decode crate. The old `mp4` crate is stale (2023).

### Cited Findings
All versions are from the crates.io API on 2026-12-20.

**shiguredo_mp4** ([GitHub](https://github.com/shiguredo/mp4-rs))
- 2026.6.0-canary.4 (2026-12-19), Apache-2.0, 94k recent downloads.
- README features: zero dependencies, sans I/O, `no_std`, zero unsafe. It handles MP4 and fragmented MP4 mux/demux, CMAF brands and CENC, and has a WASM API.
- Codecs: AAC, Opus, FLAC, VP8, VP9, AV1, H.264 (avc1), and HEVC (hev1/hvc1).
- The maintainer policy (Shiguredo) says: "We will not respond to PRs or issues that have not been discussed on Discord" (Japanese-only).

**mp4-atom:** 0.17.1 (2026-11-04), MIT/Apache, 588k recent downloads, 34 stars. It is the MoQ project's atom encoder and decoder ([GitHub](https://github.com/kixelated/mp4-atom)). The MoQ project also publishes `moq-mux` 0.22.5 (MIT/Apache).

**muxide** ([GitHub](https://github.com/Michael-A-Kuykendall/muxide))
- 0.5.0 (2026-10-19), MIT/Apache, about 38k recent downloads.
- It takes "already-encoded audio/video frames" (H.264, HEVC, AV1, AAC, Opus) and writes a fast-start-ready MP4, with "no FFmpeg".

**Other MP4 crates**
- `mp4forge` 0.8.0 (2026-05-26), MIT/Apache, only 330 recent downloads.
- `re_mp4` 0.6.0 (2026-11-27), MIT, a parser used by Rerun.
- `mp4` 0.14.0 was last released 2023-08-01 (stale).
- `mp4parse` (Mozilla, MPL-2.0) 0.17.0 was last released 2023-05.
- `mp4-merge` (Gyroflow) 0.2.1.

**WebM and Matroska crates**

| Crate | Version (date) | Licence | Role |
|---|---|---|---|
| `matroska-demuxer` | 0.8.3 (2026-12-20) | Zlib/MIT/Apache | Demux |
| `webm-iterable` | 0.7.1 (2026-08-28) | MIT | Read, plus a `WebmWriter`; README says parsing, writing and unknown-size streaming work ([GitHub](https://github.com/austinleroy/webm-iterable)) |
| `mkv-element` | 0.4.0 (2026-03-02) | MIT | Reader and writer, about 3k downloads |
| `matroska` | 0.30.1 | MIT/Apache | Metadata only |
| `webm` | 2.2.1 (2026-08-25) | MPL-2.0 | Wraps libwebm |

**symphonia:** 0.6.1 (2026-08-13), MPL-2.0, about 13.9M recent downloads ([crates.io](https://crates.io/crates/symphonia)).

### Inferences
- **MP4 recording.** `shiguredo_mp4` is the most complete pure-Rust MP4 and fMP4 muxer/demuxer, and its codec list matches what LATCH records (H.264, VP9, AV1 and Opus in MP4). `muxide` is a simpler alternative.
  - Both remove libavformat from the Record Video path if encoding is done by OS or codec crates.
  - Shiguredo's no-outside-PRs policy is a maintenance risk; vendor or pin it.
- **WebM recording.** `webm-iterable`'s writer is workable but low-level: you assemble EBML tags yourself, including Cues for seekability. `webm` (libwebm, MPL-2.0 file-level copyleft, fine for MIT apps) is the battle-tested muxer.
- **Licence check.** MPL-2.0 (symphonia, webm, mp4parse) is compatible with shipping an MIT app; only modifications to MPL files must stay MPL.

### Gaps
- No interoperability reports, such as QuickTime or browser playback of shiguredo or muxide output.
- I didn't confirm whether `mkv-element` writes Cues or SeekHead.

## 7. Native video playback that beats hand-rolling (AVPlayer to wgpu, GStreamer, libmpv, Vulkan Video)

### Takeaway
Several new options shrink this blocker.
- **macOS:** `avplayer` 0.11.1 (MIT/Apache, Dec 2026) wraps AVPlayer, AVPlayerItemVideoOutput and AVAssetReader through a Swift bridge, with a CVPixelBuffer output. With `objc2-core-video` or `CVMetalTextureCache`, that gives AVPlayer frames into wgpu. It is young (0 stars, Swift runtime needed, macOS 12+).
- **Cross-platform hardware H.264 decode and encode:** `gpu-video` 0.5.0 (MIT, Software Mansion/Smelter) uses Vulkan Video straight into `wgpu::Texture`s (NV12), with no FFmpeg. It decodes H.264 only for now. It suits Windows and Linux on Vulkan, but not macOS (no Vulkan Video), and not the Pi 5, which has no H.264 hardware.
- **libmpv** (`libmpv2` 7.0.1, LGPL-2.1, Nov 2026) renders only through OpenGL, D3D11 or software. It has **no Metal or Vulkan render API**, so it doesn't fit a wgpu/Metal host on macOS without GL interop.
- **GStreamer** (gstreamer-rs 0.25.4) remains the heavy all-in-one route.
- **Shiguredo's binding family** gives an FFmpeg-free per-platform codec stack (Apache-2.0): VideoToolbox, AudioToolbox, NVENC, AMF, oneVPL, V4L2, libvpx, dav1d, SVT-AV1, AOM, Opus and libyuv.

### Cited Findings
**avplayer** ([GitHub](https://github.com/doom-fish/avplayer-rs); [COVERAGE.md](https://github.com/doom-fish/avplayer-rs/blob/main/COVERAGE.md))
- 0.11.1 (2026-12-10), MIT/Apache-2.0, repo created 2026-05-16, 0 stars.
- It covers AVPlayer, AVQueuePlayer, AVPlayerLooper, AVURLAsset and AVAssetReader.
- Its `AVPlayerItemVideoOutput` wrapper supports "pixel-buffer queries" and `suppressesPlayerRendering`.
- It needs macOS 12+ and `MACOSX_DEPLOYMENT_TARGET=12.0`, because the Swift-concurrency runtime loads via `@rpath`.

**objc2-av-foundation:** 0.3.2 (2025-10-04), Zlib/Apache/MIT, about 2.65M downloads. These are generated raw bindings, the lower-level alternative ([crates.io](https://crates.io/crates/objc2-av-foundation)).

**gpu-video** ([README](https://github.com/software-mansion/smelter/tree/master/gpu-video); [crates.io](https://crates.io/crates/gpu-video))
- 0.5.0 (2026-11-10), MIT, renamed from `vk-video`. It does "hardware video decoding and encoding… with wgpu integration. No FFmpeg code is used".
- Codecs: H.264 decode and encode; HEVC encode only; AV1 encode in progress.
- Frames are a `VideoTexture` wrapping `wgpu::Texture` NV12 planes, which "never leave the GPU memory".

**libmpv render API** ([render.h](https://github.com/mpv-player/mpv/blob/master/include/mpv/render.h); [mpv Copyright](https://github.com/mpv-player/mpv/blob/master/Copyright))
- Supported backends are "Direct3D 11… OpenGL… Software". mpv 0.42.0 was released 2026-11-05.
- mpv is GPLv2+ by default and LGPLv2.1+ "if built without using any GPL only files" via `-Dgpl=false`. The project says this switch "does not in itself create a LGPLv2.1+ license grant".

**libmpv2 crate:** 7.0.1 (2026-11-07), LGPL-2.1. Its README lists an `opengl` rendering feature (SDL2 example) ([crates.io](https://crates.io/crates/libmpv2); [GitHub](https://github.com/kohsine/libmpv-rs)).

**gstreamer:** 0.25.4 (2026-09-21), MIT/Apache bindings ([crates.io](https://crates.io/crates/gstreamer)).

**Shiguredo crates** ([crates.io search](https://crates.io/search?q=shiguredo)). All checked crates are Apache-2.0.
- `shiguredo_video_toolbox` 2026.2.0 (Nov 2026, 121k recent downloads): "VideoToolbox hardware video encoders and decoders".
- `shiguredo_audio_toolbox`, `shiguredo_nvcodec`, `shiguredo_amf`, `shiguredo_vpl`, `shiguredo_v4l2`, `shiguredo_libvpx`, `shiguredo_dav1d`, `shiguredo_svt_av1`, `shiguredo_aom`, `shiguredo_opus` and `shiguredo_libyuv`.
- There is also `shiguredo_webrtc` (libwebrtc bindings) and `shiguredo_fdk_aac`, which uses runtime dynamic loading.

**cros-codecs:** 0.0.6 (BSD-3, 2025-06), ChromeOS's VA-API/V4L2 stateless codec crate for Linux ([crates.io](https://crates.io/crates/cros-codecs)).

**egui-video:** 0.9.0, last updated 2024-10-28 (stale) ([crates.io](https://crates.io/crates/egui-video)).

### Inferences
**macOS Video Player.** Two routes:
- `avplayer` (for `AVPlayerItemVideoOutput`) plus `objc2-core-video` (`CVMetalTextureCache`) plus wgpu's Metal HAL import, which is the existing `vtsampler` pattern. This removes most of the hand-written Objective-C, and AVPlayer handles A/V sync.
- If the Swift-bridge dependency or its 0-star status is unacceptable, use `objc2-av-foundation` directly, which is mature but raw.

**Windows and Linux desktop.**
- `gpu-video` gives zero-copy H.264 into wgpu on Vulkan GPUs. It doesn't cover VP9/AV1 decode, audio or sync.
- So the realistic stack is FFmpeg (ffmpeg-the-third or ffmpeg-next) with hwaccel and an audio-master clock. Use `gpu-video` as an optional fast path once it decodes HEVC/AV1.

**libmpv.** It solves sync and formats, but on macOS it would need OpenGL, which Apple deprecated, plus GL-to-Metal interop. On Windows, D3D11 into wgpu DX12 needs a shared handle. That is not a clear win over AVPlayer plus FFmpeg. LGPL compliance also requires a `-Dgpl=false` build of mpv and of its FFmpeg.

**FFmpeg-free option.** The Shiguredo family plus `shiguredo_mp4` plus dav1d/libvpx makes an FFmpeg-free Record Video and CLASP pipeline possible:
- VideoToolbox on macOS, NVENC/AMF/oneVPL on Windows and Linux, libvpx/SVT-AV1 everywhere, and OpenH264 loaded at runtime.

It is one vendor whose policy refuses outside PRs, so treat it as a dependency to vendor, not a community project. FFmpeg is still needed for the arbitrary-format nodes (Convert, Probe, Trim).

### Gaps
- `avplayer`'s pixel-buffer path wasn't tested; its README says "The displayed pixel buffer returns `None`" for one API before macOS 13, which needs checking.
- `gpu-video` isn't verified on AMD/Intel or on Linux Mesa drivers that strip H.264 for patent reasons.
- No measured bundle size for GStreamer.framework or libmpv on macOS.
