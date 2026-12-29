# Native routes for the Emulator (EmulatorJS) and Live2D nodes: Rust desktop host

Research date 2026-12-20. Not legal advice. Pages fetched on that date unless marked otherwise.

## (A1) Writing a libretro frontend in Rust: crates, core loading, video, audio, input, save states, options

### Takeaway
There is no mature, maintained Rust libretro *frontend* crate. retro-rs is the only live one (0.7.1, 2026-12-12), built for game-playing agents, with almost no docs. The libretro C API is small and MIT-licensed, so LATCH should write its own thin frontend: libloading plus a `-sys` bindings crate, a software-framebuffer path first, and the hardware-render path (OpenGL/Vulkan) later and only where needed.

### Cited Findings
- retro-rs is "A Rust front-end for libretro cores". The latest version is 0.7.1, dated 2026-12-12; 0.7.0 (2026-12-09) was yanked. It depends on `libloading` and `printf-compat`, with optional `gl`, `surfman` and `euclid`. Docs cover 0 of 76 items. Owner: JoeOsborn — [docs.rs retro-rs](https://docs.rs/crate/retro-rs/latest)
- The retro-rs README calls it a "Minimal libretro frontend for computer-controlled game-playing agents". It ships no cores (get them from the libretro buildbot) and warns against loading several cores, or one core twice, in one process, because libretro doesn't guarantee thread safety. The repo has 9 stars and 71 commits — [GitHub JoeOsborn/retro-rs](https://github.com/JoeOsborn/retro-rs)
- An earlier retro-rs (0.5.6, 2025-11-07) listed `libloading` and `rust-libretro-sys` as dependencies — [WebSearch summary of docs.rs retro-rs](https://docs.rs/crate/retro-rs/0.5.0)
- `rust-libretro`, `libretro-core` and `libretro-backend` are for writing *cores*, not frontends. libretro-backend was last released in 2017 — [docs.rs rust_libretro](https://docs.rs/rust-libretro/latest/rust_libretro/), [koute/libretro-backend](https://github.com/koute/libretro-backend), [docs.rs libretro-core](https://docs.rs/libretro-core)
- Hobby frontends exist: rust-libretro-frontend ("very minimal", a learning exercise) and rustro_arch (loads cores through libloading) — [danielwolbach/rust-libretro-frontend](https://www.github.com/danielwolbach/rust-libretro-frontend), [rustro_arch](https://github.com/retrogamedeveloper/rustro_arch)
- **Lifecycle.** The frontend:
  1. checks `retro_api_version()` against `RETRO_API_VERSION`;
  2. sets the callbacks;
  3. calls `retro_init()`, then `retro_set_controller_port_device()` and `retro_get_system_info()`;
  4. calls `retro_load_game()`, giving a path if `need_fullpath` is true, otherwise the bytes in memory;
  5. calls `retro_get_system_av_info()` for FPS and sample rate;
  6. calls `retro_run()` once per frame.

  Within each `retro_run` the core calls the video callback exactly once and polls input at least once. Audio arrives either one stereo frame at a time or as a batch of interleaved stereo frames; use only one, and avoid batches under 32 frames. The frontend owns timing (vsync, fast-forward). The environment callback is the generic extension channel and returns whether the frontend recognised the request — [libretro docs: Developing cores](https://docs.libretro.com/development/cores/developing-cores/)
- **Save states.** `retro_serialize_size()` returns 0 when a core can't save state. The size must not grow between load and unload. `retro_serialize`/`retro_unserialize` return a bool. Rewind and netplay rely on them — [same](https://docs.libretro.com/development/cores/developing-cores/)
- **Threading.** The API makes no thread-safety guarantees. Calls outside `retro_run` on the main thread are discouraged — [same](https://docs.libretro.com/development/cores/developing-cores/)
- The libretro API itself is MIT-licensed. RetroArch is GPLv3 — [libretro docs: Licenses](https://docs.libretro.com/development/licenses/)

### Inferences
- **Recommended shape.** Write an in-house `latch-libretro` module, either on `rust-libretro-sys` (bindgen of libretro.h) or on hand-written bindings. Load cores with `libloading`, which uses dlopen on Unix and LoadLibrary on Windows. Two consequences:
  - libretro cores keep global state, so loading one core twice in a process isn't safe. Two Emulator nodes running the same core need two processes, or one process per core (as retro-rs warns).
  - A child process per emulator instance also isolates crashes and the GPL boundary (see A3). It costs IPC: shared-memory frames, plus an audio ring buffer.
- **Video, software path.** Most 8/16-bit and handheld cores render in software (my understanding; not verified per core). The video callback hands over a framebuffer in one of three pixel formats chosen through the environment: 0RGB1555, XRGB8888 or RGB565. The frontend converts it and uploads it to a `wgpu::Texture` with `queue.write_texture` each frame. This maps straight onto LATCH's texture outputs.
- **Video, hardware path.** Cores such as mupen64plus_next, parallel-n64, ppsspp, flycast and Beetle PSX HW ask for a GL/GLES or Vulkan context through `RETRO_ENVIRONMENT_SET_HW_RENDER`. They draw into a frontend-provided FBO (`get_current_framebuffer`). Neither the context type nor the FBO contract was verified on the fetched page, which doesn't cover HW render; check libretro.h. Bridging that into wgpu means one of two things:
  - **Vulkan:** use the libretro Vulkan HW interface and share VkImages with wgpu-hal's Vulkan backend. This works on Linux and Windows, but there's no native Vulkan on macOS, only MoltenVK.
  - **GL:** create a GL context (e.g. surfman/glutin), render to an FBO, then copy the result out. Readback is simplest. Zero-copy needs IOSurface on macOS, DMA-BUF on Linux, or DXGI shared handles on Windows.

  This is the largest engineering item and is optional. Software cores cover NES, SNES, GB/GBC, GBA, Genesis, SMS/GG, PCE, Atari and arcade (fbneo). PSX (pcsx_rearmed) has software rendering by default.
- On macOS, OpenGL is deprecated but still runs, so HW-GL cores will work through Apple's GL-on-Metal layer for now. That is a durability risk.
- **Audio.** The frontend resamples from the core's `sample_rate` (av_info) to the audio graph's rate and pushes the result into a lock-free ring that the native audio-graph node reads. The core's sample rate often isn't 48 kHz exactly (e.g. 32040.5 Hz for SNES; from memory, not verified).
- **Input.** `input_state(port, device, index, id)` is the hook that already-mapped LATCH node values (gamepad/MIDI → RetroPad bits/analog) answer. This replaces EmulatorJS's simulated key events.
- **Core options.** The frontend must answer the environment calls for core options (variables, or the v1/v2 option definitions) and store the user's choices per node. Not verified on the fetched page; check libretro.h.

### Gaps
- I didn't fetch libretro.h or the HW-render docs directly. The exact `RETRO_HW_CONTEXT_*` enum values and the v2 core-options semantics should be confirmed from https://github.com/libretro/libretro-common/blob/master/include/libretro.h
- I found no Rust project that bridges libretro HW-render cores into wgpu.
- I didn't check whether retro-rs's optional `surfman`/`gl` features implement HW render.

## (A2) Which cores EmulatorJS uses, their licenses, and whether native builds exist

### Takeaway
EmulatorJS (late 2026) maps about 45 systems to ~50 libretro cores. Most are GPLv2/GPLv3. Several defaults are **non-commercial**: snes9x (SNES), genesis_plus_gx (Mega Drive/Game Gear/Sega CD), picodrive (32X), mame2003, opera (3DO), and the FB Alpha family. These are standard libretro cores with native builds on the libretro buildbot. A Kodi mirror shows macOS arm64 snes9x builds as recently as 2025-10.

### Cited Findings
EmulatorJS core list, with licenses joined from libretro docs — [EmulatorJS cores](https://emulatorjs.org/docs4devs/cores), [libretro docs: Licenses](https://docs.libretro.com/development/licenses/):

| System | Default core | License | Alternatives (license) |
|---|---|---|---|
| NES | fceumm | GPLv2 | nestopia (GPLv2) |
| SNES | snes9x | **Non-commercial** | bsnes (GPLv3) |
| GB | gambatte | GPLv2 | |
| GBA | mgba | MPL-2.0 | |
| Virtual Boy | beetle_vb | GPLv2 | |
| NDS | melonds | GPLv3 | desmume / desmume2015 (GPLv2) |
| N64 | mupen64plus_next | GPLv3 (listed as "Mupen64Plus") | parallel-n64 (GPLv3) |
| PSX | pcsx_rearmed | GPLv2 | mednafen_psx_hw / Beetle PSX (GPLv2) |
| Mega Drive, Game Gear, Sega CD | genesis_plus_gx | **Non-commercial** | genesis_plus_gx_wide |
| 32X | picodrive | **MAME non-commercial** | |
| Master System | smsplus | not listed | |
| Saturn | yabause | GPLv2 | |
| 3DO | opera | **Non-commercial** | |
| Atari 2600 | stella2014 | GPLv2 ("Stella") | |
| Atari 7800 | prosystem | GPLv2 | |
| Lynx | handy | zlib | |
| Jaguar | virtualjaguar | GPLv3 | |
| Commodore (c64, c128, pet, plus4, vic20) | vice_* | GPLv2 | |
| Amiga | puae | GPLv2 | |
| DOS | dosbox_pure | GPLv2 | |
| ColecoVision | gearcoleco | GPLv3 | |
| PSP | ppsspp | GPLv2 | |
| Arcade | fbneo | not listed by name; "FB Alpha" entries non-commercial | fbalpha2012_cps1/cps2 (non-commercial) |
| MAME 2003 | mame2003 | **MAME non-commercial** | mame2003_plus (MAME non-commercial) |
| 3DS | azahar | not listed; "Citra" GPLv2 | |
| Others | a5200, mednafen_pce, mednafen_pcfx, mednafen_ngp, mednafen_wswan, same_cdi | not looked up | |

- Dolphin (GameCube/Wii) is listed as unavailable: "One frame per 5 seconds with an RTX 5090 + 9950X3D" — [EmulatorJS cores](https://emulatorjs.org/docs4devs/cores)
- libretro's licence page says non-commercial cores "may not be sold" or used in commercial products without the copyright holders' approval. It lists Lakka itself as non-commercial — [libretro docs: Licenses](https://docs.libretro.com/development/licenses/)
- RetroArch on macOS downloads cores from the buildbot by default, and buildbot cores are built on libretro's GitLab CI — [libretro docs: OSX compilation](https://docs.libretro.com/development/retroarch/compilation/osx)
- Native macOS arm64 builds of the snes9x libretro core are distributed as Kodi add-ons: game.libretro.snes9x 1.63.0.55, modified 2025-10-31 — [Debian mirror of Kodi add-ons](https://cdimage.debian.org/mirror/xbmc.org/addons/omega/game.libretro.snes9x+osx-arm64/), [MIT mirror](https://mirrors.mit.edu/kodi/addons/omega/game.libretro.snes9x+osx-arm64)
- arm64 Linux builds of genesis_plus_gx exist in the libretro Launchpad PPA — [Launchpad libretro/testing arm64 build](https://answers.launchpad.net/~libretro/+archive/ubuntu/testing/+build/26232869)
- The libretro project's licensing record: in 2014 libretro accused Hyperkin's RetroN 5 of shipping GPL cores (and non-commercial ones) in a commercial product — [Engadget 2014](https://www.engadget.com/2014/09/28/retroarch-authors-retron-5s-emulators-code-violate-licenses). This is older information but shows the community enforces these licences.

### Inferences
- **Buildbot layout** (from memory, not fetched; verify before scripting the bundle):
  - URLs follow `https://buildbot.libretro.com/nightly/<platform>/<arch>/latest/<core>_libretro.<ext>.zip`.
  - Platforms: `apple/osx/arm64`, `apple/osx/x86_64`, `windows/x86_64`, `linux/x86_64`, `linux/armhf`, `linux/armv7-neon-hf`. A Linux aarch64 (Pi 64-bit) directory has existed but has historically had fewer cores.
  - "Stable" per-release builds live under `/stable/<version>/...`.
- LATCH should pin a stable release and record hashes in the bundle manifest rather than track nightly builds.
- **Raspberry Pi.** All software cores in the table compile for aarch64 Linux. Distros (RetroPie, Lakka, Batocera) ship them, as does the Launchpad PPA above. Performance is the limit: N64, PSP, Saturn, NDS and 3DS are marginal or worse on a Pi 4/5.
- **The SNES and Sega defaults.** These are exactly the systems most users will try, and both defaults are non-commercial. Two alternatives:
  - SNES: bsnes is GPLv3 but much heavier.
  - Mega Drive: no GPL core is in EmulatorJS's list for MD. PicoDrive is also MAME non-commercial. BlastEm (GPLv3) has a libretro core, from memory; verify.

### Gaps
- smsplus, fbneo (current upstream FBNeo is, from memory, non-commercial), azahar, a5200 and the mednafen PCE/NGP/WS licences weren't on the libretro licence page as fetched. Check each repo's LICENSE.
- I didn't verify per-core availability for each platform directory on buildbot.libretro.com, especially linux/aarch64. Script a crawl of the index pages.

## (A3) Licensing: an MIT app bundling GPL and non-commercial cores as dlopen'd plugins

### Takeaway
The FSF says plug-ins dynamically linked to a host that make function calls and share data structures form a single combined work. libretro cores do exactly that, so the FSF would treat LATCH + a GPL core in one process as one work. The practical precedents are:
- RetroArch is GPLv3.
- OpenEmu is BSD with each core under its own licence.
- Kodi's frontend is GPL, and Kodi ships libretro cores as add-ons.

The lowest-risk route for an MIT app is to keep the host MIT, distribute GPL cores as separate files under their own licences with their source offered, and ideally run them in a separate process over IPC, which is closer to "separate programs" and "aggregate". Non-commercial cores can't go in anything sold or monetised. They should be user-downloaded or omitted, not bundled, if LATCH may ever be sold. This is not legal advice.

### Cited Findings
- FSF, on a plug-in for a GPL program (`#GPLAndPlugins`): "you must license the plug-in under the GPL or a GPL-compatible free software license". Also: "A main program that is separate from its plug-ins makes no requirements for the plug-ins." — [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#GPLAndPlugins)
- FSF, on a nonfree program that loads a GPL plug-in (`#NFUseGPLPlugins`): if they form a single combined program, "the main program must be released under the GPL or a GPL-compatible free software license". Also: "if they are separate works then the license of the plug-in makes no requirements about the main program." — [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#NFUseGPLPlugins)
  - MIT is GPL-compatible, so an MIT host passes even under the strictest reading. What it can't do is impose terms beyond the GPL on the *combined* distribution.
- FSF on aggregates (`#MereAggregation`): "An 'aggregate' consists of a number of separate programs, distributed together on the same CD-ROM or other media." — [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html#MereAggregation)
- The libretro API is MIT; RetroArch is GPLv3; cores carry varied licences, some non-commercial — [libretro docs: Licenses](https://docs.libretro.com/development/licenses/)
- OpenEmu is BSD licensed — [Wikipedia: OpenEmu](https://en.wikipedia.org/wiki/OpenEmu). A community fork's README says the app and SDK are BSD 2-Clause while individual cores carry their own licences (GPLv2, MPL 2.0, LGPL 2.1, and others). That is a secondary source — [OpenEmu-Silicon README](https://github.com/nickybmon/OpenEmu-Silicon)
- Provenance (iOS) keeps a per-core LICENSES.md, e.g. a FreeDO core under GPL-2.0-only — [Provenance LICENSES.md](https://raw.githubusercontent.com/Provenance-Emu/Provenance/develop/LICENSES.md)
- Non-commercial cores "may not be sold" or used in commercial products without approval — [libretro docs: Licenses](https://docs.libretro.com/development/licenses/)
- License volatility is real. DuckStation (PS1) moved to a no-commercial-use, no-derivatives licence in 2024 — [GamingOnLinux 2024](https://www.gamingonlinux.com/2024/09/playstation-1-emulator-duckstation-changes-license-for-no-commercial-use-and-no-derivatives/comment_id=269191). This is older information and only a comment page was fetched.

### Inferences
- **The GPL itself isn't the problem for LATCH.** The MIT host is GPL-compatible, so a combined LATCH + GPL core can be distributed if the combination is offered under GPL terms. That means corresponding source for the cores, plus LATCH's own source, which is already public under MIT.
- **What the GPL does constrain** is any future proprietary piece linked into the same process: a closed plug-in, or Cubism Core (below). Live2D Core (proprietary, with no-copyleft clauses) and a GPL core loaded into the *same process* would be the worst case: two licences that can't both be satisfied for one combined work.
- **Hence: run emulator cores out of process.** Use one `latch-retro-host` helper executable per Emulator node, which also solves the libretro global-state limit. Keep it separate from the main process, where Cubism Core would live.
- **GPLv2-only and GPLv3 cores** are mutually incompatible only if linked *together*. Separate processes avoid that too.
- **Non-commercial cores.** Bundling them is fine for a free, never-monetised download, but it taints any paid tier, store sale, or hardware bundle (the RetroN 5 precedent). Options:
  - ship only GPL/MPL/zlib defaults (fceumm, bsnes, gambatte, mgba, pcsx_rearmed, mupen64plus_next ...);
  - offer snes9x / genesis_plus_gx / picodrive / mame2003 / opera / fbneo as a user-initiated download from the buildbot, which makes the user the downloader.
- **GPL compliance when bundling:**
  - include each core's licence text;
  - include a written offer, or link to the exact source commit;
  - pin versions so the offered source matches the binary.
- **ROMs and BIOS.** These are user-supplied, as today. PSX, Saturn, Sega CD and NDS (optional) need BIOS files the app must not ship.

### Gaps
- I didn't confirm how Kodi's add-on repo or OpenEmu officially describe their GPL boundary; no official OpenEmu licensing page was retrieved.
- Ludo (a Go libretro frontend) wasn't checked; from memory it is GPLv3.
- There is no case law here. The FSF position is an interpretation; courts haven't settled the dynamic-linking question.

## (A4) Pure-Rust emulator cores as alternatives

### Takeaway
Credible pure-Rust options exist for NES (TetaNES, with a reusable `tetanes-core` and already on wgpu) and for GB/GBA (gamegirl, RustBoyAdvance-NG). None publish test-ROM accuracy results comparable to mGBA, gambatte or Mesen. They suit an MIT/permissive, in-process, no-GPL path for a few systems, not a replacement for libretro's breadth.

### Cited Findings
- TetaNES is a cross-platform NES emulator in Rust using wgpu, split into a UI binary and a reusable `tetanes-core` library for custom applications. It runs on Linux, macOS, Windows and web (WASM). The author calls it "fairly accurate", able to play most NES titles — [GitHub lukexor/tetanes](https://github.com/lukexor/tetanes), [docs.rs tetanes 1.0.0](https://docs.rs/crate/tetanes/1.0.0), [tetanes-core](https://docs.rs/crate/tetanes-core/0.12.1)
- RustBoyAdvance-NG is a GBA emulator/debugger that claims accurate ARM7TDMI emulation. It has ~605 stars and was last pushed in August 2024 — [rustfinity listing](https://rustfinity.com/open-source/rustboyadvance-ng), [awesome.ecosyste.ms](https://awesome.ecosyste.ms/projects/michelhe.github.io%2Frustboyadvance-ng%2F)
- gamegirl is a GB/GBC/GBA emulator and debugger in Rust that claims most commercial GBA games run glitch-free — [GitHub anellie/gamegirl](https://github.com/anellie/gamegirl)
- Nesium is a Rust NES emulator aiming for cycle accuracy, still "early stages" per its own wiki — [nesium wiki](https://github.com/mikai233/nesium/wiki)

### Inferences
- **NES: TetaNES-core is a viable in-process MIT/Apache option.** Check its licence; I believe it is MIT/Apache-2.0, but that's unverified. Run it alongside fceumm via libretro.
- **GBA:** mgba's MPL-2.0 is file-level copyleft and friendlier than GPL. mgba remains the accuracy reference.
- **No pure-Rust SNES, Genesis, PSX or N64 core of comparable quality turned up in this search.** libretro is the only route for breadth.

### Gaps
- No independent accuracy data (blargg, mooneye or AccuracyCoin results) was found for any Rust emulator.
- TetaNES, gamegirl and RBA-NG licences weren't confirmed.

## (B1) Cubism SDK for Native: platforms, renderers, Core library form, Linux ARM64 / Pi

### Takeaway
- The official platform table covers Windows, macOS, Linux (64-bit only), Android and iOS, plus HarmonyOS in the samples README.
- Renderers: OpenGL everywhere; Metal on macOS (via Mac Catalyst) and iOS; D3D9 and D3D11 on Windows; Vulkan on Windows and Linux.
- Cubism Core is closed source, binary only, from the SDK download package, never on GitHub.
- Linux ARM64 / Raspberry Pi is **not** listed officially. Forum reports conflict; at most it is "experimental" in recent packages.

### Cited Findings
- Platform table ("Updated: 09/29/2026"; the last Native-specific change was 12/19/2024): `[source]` is [Live2D docs: Platform support status](https://docs.live2d.com/en/cubism-sdk-manual/platform/)

  | Renderer | Windows | macOS | Linux | Android | iOS | Source |
  |---|---|---|---|---|---|---|
  | OpenGL | ✓ | ✓ | ✓ | ✓ | ✓ | [source] |
  | Metal | – | ✓ (via Mac Catalyst) | – | – | ✓ | [source] |
  | DirectX 9.0c | ✓ | – | – | – | – | [source] |
  | DirectX 11 | ✓ | – | – | – | – | [source] |
  | Vulkan | ✓ | – | ✓ | – | – | [source] |
  | Cocos2d-x | ✓ | ✓ | ✓ (Ubuntu 18.04) | ✓ | ✓ | [source] |

  Linux and iOS: "Only 64-bit architecture is supported."
- CubismNativeSamples:
  - **Tested on:** Windows 10 23H2 and Windows 11 25H2 (VS 2017/2019/2022); macOS 26.4 and iOS 26.4 (Xcode 26.3); Android 16; HarmonyOS NEXT 5.1; Linux (Amazon Linux 2, AlmaLinux 9, Ubuntu 24.04.3).
  - **Samples:** D3D9, D3D11, Metal, OpenGL, Vulkan.
  - **Compatibility:** "compatible with Cubism 5.3". The upcoming "Cubism 5 SDK for Native R2" drops Cocos2d-x.
  - **Core:** not in the repo; download it separately and put it in `Core/`.

  — [GitHub Live2D/CubismNativeSamples](https://github.com/Live2D/CubismNativeSamples)
- CubismNativeFramework is used "in conjunction with the Cubism Core library", and Core for Native is not included in the repository — [GitHub Live2D/CubismNativeFramework](https://github.com/Live2D/CubismNativeFramework)
- Cubism Core isn't on GitHub; it is "included in the distribution package" — [Live2D docs: Cubism SDK for Native](https://docs.live2d.com/en/cubism-sdk-manual/cubism-sdk-for-native) (page dated 2023-05-25); [Live2D docs: Cubism Core](https://docs.live2d.com/en/cubism-sdk-manual/cubism-core/)
- Linux aarch64 and Raspberry Pi, conflicting community evidence (none of it official):
  - Older Live2D forum staff reply: Core for Native has no Linux aarch64 build, x86_64 only — [Live2D community: SDK for Native 5-r.1 for OpenGL](https://community.live2d.com/discussion/1994/cubismsdkfornative-5-r-1-for-opengl); [Creators forum: 5-r.1 linux](https://creatorsforum.live2d.com/t/topic/3109)
  - A thread reporting no Raspberry Pi x64 support, though a 32-bit build reportedly worked for one user — [Creators forum: .so for Raspberry Pi x64?](https://creatorsforum.live2d.com/t/topic/808)
  - A newer user post in a RISC-V request mentions `Core/lib/experimental/linux/arm64/` and an experimental Raspberry Pi folder in recent packages. Unverified — [Live2D community: RISC-V Core request](https://community.live2d.com/discussion/comment/4531)
- GDCubism (Godot) build docs show how a third-party project builds against the downloaded Core — [GDCubism build docs](https://mizunagikb.github.io/gd_cubism/gd_cubism/0.9/en/build.html)

### Inferences
- **macOS arm64, Windows x64 and Linux x64 are covered** by the official Core. From memory of SDK packages (verify by downloading): Core ships as static libraries per platform (`.a` / `.lib`, with MD/MT variants on Windows), plus a dynamic library (`.dll`/`.dylib`/`.so`) under `Core/dll`.
- **For Rust, link the dynamic Core** at runtime with libloading. Keeping Core as a separate file also matches the "user downloads Core" option below.
- **Raspberry Pi is the platform most likely to be impossible officially.** If the package has an `experimental/linux/arm64` (or Pi) Core, it can be used but isn't supported. Otherwise Live2D on Pi needs either the WASM Core (`live2dcubismcore.js`, same proprietary licence) under a WASM runtime such as wasmtime, or a third-party reimplementation (B3). Running the WASM Core outside a browser is untested by me and still subject to the Proprietary licence.
- **None of the official renderers target wgpu.** The Framework's renderer would have to be ported. Its GL/Metal/Vulkan code shows the masking (clipping) and blend-mode recipes.

### Gaps
- I couldn't download the current SDK for Native package to confirm Core file types, architectures, the experimental folder, or the exact version (5-r.4 / 5-r.5 / R2) as of 2026-12. The download needs licence acceptance on https://www.live2d.com/en/download/cubism-sdk/
- I didn't confirm whether Core for Native 5.x still matches the Core 5.1.0 that LATCH's web build uses.

## (B2) Licensing: SDK Release License, Proprietary and Open Software Licenses; can an open-source app bundle Core?

### Takeaway
Three documents govern the SDK:
- **Cubism Core** is under the *Live2D Proprietary Software License*. Redistribution is allowed only as listed "Redistributable Code", inside a Derivative Work, unmodified, with protective terms passed to end users. It bars any licence that releases the code in source form or lets third parties alter it.
- **The Framework** is under the *Live2D Open Software License*. It is source-available, not OSI open source. Live2D's agreement page says "Porting" is allowed if the port stays under the Live2D OSL, and a conflicting licence such as MIT can't be applied to the port. Publishing a Derivative Work needs a Publication License Agreement unless an exemption applies.
- **The release-licence exemption is the biggest risk for LATCH.** Individuals and small enterprises under ¥10M annual sales are exempt, but **not Expandable Applications**. An app that loads an indefinite number of user-supplied models plausibly *is* one. Expandable Applications need review and a revenue model; "fully free apps are generally not eligible".

### Cited Findings
- **Release licence basics.**
  - A licence is needed for "business entities publishing a content using Live2D SDK", and only at release, not during development.
  - Individuals and small-scale enterprises are exempt from the licence and fee, "except Expandable Application".
  - The agreement must be completed "at least one month prior to the release".
  - VTuber streaming needs a separate licence above ¥20M annual revenue under certain conditions.
  - Plans exist for Game, VTuber, AI/Chatbot, Tool/Software and Other. Embedded, event and runtime uses are "contact us".

  — [Live2D: SDK License](https://www.live2d.com/en/sdk/license/)
- **Expandable Application.**
  - Definition: "any work having significant expandability among services or content utilizing SDK products". It covers derivative works that generate an indefinite number of models by adding or combining files or data, and works bundling many works.
  - Every one must be reviewed for approval and sign a special Publication License Agreement, even General Users and Small-Scale Enterprises.
  - It needs a valid revenue model ("fully free apps are generally not eligible"), sales reports and revenue share, and must display the Expandable Application logo and appear in the Showcase. Approval isn't guaranteed.
  - Fees:
    - General/Small under ¥10M: no initial or annual fee, but revenue share of $1.85 [¥300] per sale or 20% of sales, whichever is higher.
    - Middle-scale (under ¥100M): ¥50,000 initial, ¥240,000 per year per platform, 5% of sales.
    - Large (over ¥100M): ¥300,000 initial, ¥1,200,000 per year per platform, 5% of sales.

  — [Live2D: Expandable Application](https://www.live2d.com/en/sdk/license/expandable/)
- **Proprietary Software License (Core).**
  - **Redistributable Code (§1.15):** files listed in `RedistributableFiles.txt`.
  - **Redistribution (§5.1–5.2):** only inside Derivative Works for end users; you must add important major functions; end users must agree to protective terms; you must indemnify Live2D; files must stay as-is.
  - **Licences (§5.3.2, §6.8):** you may not cause an "excluded license" (source-release or third-party-alterable) to apply to any part, and may not release any of the Software under a non-Live2D licence.
  - **Prohibitions (§6.2, §6.4):** no standalone distribution; no reverse engineering.
  - **Size tiers (§1.21–1.25):** small-scale/General User under ¥10M; middle ¥10M–¥100M; large ¥100M+. A parent company's sales count.
  - **Exemption (§2.2):** revocable, and doesn't cover Expandable Applications.
  - **Termination (§8.4):** you must destroy the Software and all Derivative Works.
  - The Japanese text prevails.

  — [Live2D Proprietary Software License Agreement (EN)](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)
- **Open Software License (Framework).**
  - §2.1: a right to alter. But §5.1: "Except as expressly permitted ... may not modify, port, adapt, or translate the Software."
  - §2.2.1: distribution only inside a Derivative Work that "integrates, combines or refers to" Live2D-specified Runtime Software.
  - §2.3: publishing needs a Publication License Agreement.
  - §5.6/5.7: no "excluded license", nothing under a non-Live2D licence, and notices kept.
  - §13.2: contributions assign half the rights to Live2D.

  — [Live2D Open Software License Agreement (EN)](https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html)
- **Porting precedent.** In June 2019 Live2D staff said a reimplementation of CubismNativeFramework counts as "porting". A port stays under the Live2D Open Software License, with licence comments and Live2D's copyright in source headers. Third-party licences that conflict with the Live2D OSL "cannot be applied". If compliant, it can be published on GitHub. MIT wasn't mentioned — [Live2D community thread #666](https://community.live2d.com/discussion/666/re-implementing-cubismnativeframework-is-it-allowed) (older information)
- Live2D staff have said modifying `live2dcubismcore.min.js` isn't allowed, and called one shared GitHub project a violation of the Proprietary licence — [Live2D community comment 1521](https://community.live2d.com/discussion/comment/1521), [comment 2551](https://community.live2d.com/discussion/comment/2551)
- **Rust crate precedent.** `live2d-cubism-core-sys` (FFI to Core v5) makes the user download the proprietary SDK and point an env var at it — [docs.rs live2d-cubism-core-sys](https://docs.rs/crate/live2d-cubism-core-sys/latest). `cubism-rs` likewise needs Core present at build time — [Veykril/cubism-rs](https://github.com/Veykril/cubism-rs), [you-win/cubism-rs](https://github.com/you-win/cubism-rs)

### Inferences
- **An MIT repo can hold:**
  - Rust FFI bindings to Core's C API (headers are typically redistributable; check `RedistributableFiles.txt`);
  - LATCH's own wgpu renderer, written independently;
  - an *optional* Framework port kept in a separate directory or crate under the Live2D OSL, not MIT.
- **An MIT repo can't hold:** the Framework relicensed as MIT, or Core.
- **Shipping Core inside the desktop app** is allowed as Redistributable Code, but only:
  - unmodified;
  - inside the app;
  - with end users bound to protective terms (a Live2D clause in LATCH's EULA, which an MIT app doesn't otherwise have);
  - with a Publication License or exemption in place.
- **Expandable Application status is the real blocker.** LATCH loads arbitrary user .model3.json files, which matches "indefinite number of models by adding ... files". If Live2D classifies it so, even a small individual publisher can't publish without review, and free apps are "generally not eligible".
  - This already applies to the current web and Electron builds, which load Core 5.1.0 from Live2D's CDN at runtime. The native host doesn't create the issue, but bundling Core makes LATCH the redistributor, which strengthens it.
  - **Action:** email Live2D before release with LATCH's exact use (open-source creative tool, user-supplied models, user-supplied Core) and get the classification in writing.
- **Recommended packaging, overriding "bundle everything" for this one component:** the user downloads Cubism Core for Native themselves, accepting Live2D's licence; LATCH loads it at runtime from a user-chosen path or app-data folder.
  - This mirrors what `live2d-cubism-core-sys`, cubism-rs and (from the build docs) GDCubism do, and what LATCH's web build effectively does today via the CDN.
  - It keeps LATCH from being a redistributor of Core and keeps the MIT repo clean.
  - It doesn't by itself settle the Publication or Expandable question for the Framework or Derivative Work, so ask Live2D.
- **Same-process conflict.** Core's no-copyleft clauses and the GPL cores in (A) argue strongly for separate processes, so nothing distributes a GPL core and Core as one combined work.

### Gaps
- I didn't read the contents of `RedistributableFiles.txt` (it's in the SDK package).
- I found no official statement on whether a free, open-source creative tool loading user models counts as an Expandable Application. Only Live2D can answer.
- Tool/Software plan pricing wasn't on the fetched page.
- I didn't fetch GDCubism's and Unity's redistribution practice beyond the build doc.
- No VTube Studio or VSeeFace licence pages were fetched. Both are closed-source commercial products with Live2D agreements, from memory.

## (B3) Rendering Cubism natively in Rust on wgpu: Framework portability, Rust ports, alternatives

### Takeaway
Three routes:
- **(1) Core over FFI plus an in-house wgpu renderer.** Core outputs per-drawable vertices, UVs, indices, opacity, draw order, masks and blend flags; the renderer draws them. This is the clean, licence-tractable route.
- **(2) Port the Framework's C++ renderer and motion/physics code to Rust.** This is allowed as a "port" but must stay under the Live2D Open Software License, not MIT.
- **(3) `mocari`, a "pure Rust Live2D/Cubism-compatible runtime"** with moc3 parsing, motion, expressions, physics primitives and an optional `wgpu` renderer. It would avoid Core entirely, but its licence and legal footing are unverified, and Live2D's licence forbids reverse engineering of Core.

Inochi2D/Inox2D isn't Live2D-compatible.

### Cited Findings
- mocari 0.4.3: "A pure Rust Live2D/Cubism-compatible runtime".
  - **Contents:** a `moc3` module (parse `.moc3`, build meshes); motion JSON player (transitions, priorities, events); expression playback and blending; physics primitives in `core`; backend-neutral render helpers (draw order, clipping, vertices); an optional `wgpu` renderer behind a feature flag.
  - **Not stated on the page:** licence, date, moc3 version coverage, clean-room status. No disclaimer.

  — [docs.rs mocari](https://docs.rs/mocari)
- `live2d-parser` is a pure-Rust parser (no FFI) for Cubism 2.0/3.0/4.0 formats with a `cubism_v3::moc3` module. It parses only and doesn't render — [lib.rs live2d-parser](https://lib.rs/crates/live2d-parser), [docs.rs live2d-parser](https://docs.rs/live2d-parser)
- `live2d-cubism-core-sys` 0.1.0 has raw FFI to Core v5; the user supplies the SDK — [docs.rs](https://docs.rs/crate/live2d-cubism-core-sys/latest)
- `cubism-rs` is a Rust wrapper requiring Core at build time — [Veykril/cubism-rs](https://github.com/Veykril/cubism-rs)
- `live2d` (2018) is yanked — [lib.rs live2d](https://lib.rs/crates/live2d)
- A `cubism-sdk` crate exists on lib.rs; details not fetched — [lib.rs cubism-sdk](https://lib.rs/crates/cubism-sdk)
- The Framework's Rendering module "implements graphics instructions for drawing the model on various platforms", with official GL, Metal, Vulkan, D3D9 and D3D11 backends — [CubismNativeFramework](https://github.com/Live2D/CubismNativeFramework), [Platform support](https://docs.live2d.com/en/cubism-sdk-manual/platform/)
- Live2D's Proprietary licence prohibits reverse engineering of the Software (§6.4) — [Proprietary licence](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)

### Inferences
- **Route 1 is recommended.** Core's C API (csmReviveMocInPlace, csmInitializeModelInPlace, csmUpdateModel, csmGetDrawableVertexPositions, and so on; names from memory, check the NativeCoreAPIReference PDF at https://cubism.live2d.com/sdk-doc/reference/NativeCoreAPIReference_en_r13.pdf) is small.
  - **The renderer needs:**
    - a vertex/index buffer per drawable;
    - masks: render clipping masks to an offscreen texture atlas, then sample it, the way the Framework's `CubismClippingManager` does;
    - three blend modes (normal, additive, multiplicative), plus the Cubism 5.3 blend/offscreen extensions if newer models use them;
    - premultiplied alpha and culling flags.
  - **Model-JSON parsing, motion, expressions, physics, pose, eye-blink and lip-sync** are needed to match LATCH's current node. Write them independently, from the published JSON formats and LATCH's own TypeScript usage, or port them from the Framework, which keeps that code under the Live2D OSL.
  - A wgpu renderer written from scratch against Core's API, not translated from the Framework, can arguably be MIT. That is an inference; Live2D's broad "Derivative Work" wording makes it worth confirming with them.
- **Route 3 (mocari).** It is technically the most attractive: no proprietary binary, works on a Pi or any wgpu target, fully bundleable. But a third-party moc3 reimplementation likely rests on reverse engineering of an undocumented proprietary format.
  - LATCH isn't bound by Live2D's EULA if it never downloads the SDK. Still, using mocari carries IP and compatibility risk: moc3 versions change with Cubism 5.x, and accuracy against official rendering is unknown.
  - Treat it as an experimental fallback, e.g. for the Pi, and only after checking its licence and provenance.
- **Inochi2D/Inox2D** (from memory: BSD-2, a Rust renderer, its own `.inp/.inx` format) is a separate open puppet format. It can be a parallel "Puppet" node but can't load .moc3/.model3.json.

### Gaps
- mocari's licence, repository, author, moc3 version coverage and accuracy weren't confirmed; only the docs.rs front page was read.
- I found no Rust port of CubismNativeFramework.
- Inox2D's status wasn't fetched.

## (A+B) What is impossible, and why

### Takeaway
Nothing in (A) is technically impossible; only some licensing setups are ruled out. (B) has two hard limits: a supported native Core on Raspberry Pi (Linux ARM64), and placing Core or a Framework port under MIT. Live2D's Expandable Application rule may also make *any* free, user-model-loading release need Live2D's approval.

### Cited Findings
- No official Linux ARM64 / Pi Core; only "64-bit" Linux is listed, and forum staff said x86_64 only — [Platform support](https://docs.live2d.com/en/cubism-sdk-manual/platform/), [community 1994](https://community.live2d.com/discussion/1994/cubismsdkfornative-5-r-1-for-opengl)
- Core can't be modified, reverse engineered, put under any third-party licence, or distributed outside a Derivative Work — [Proprietary licence §5–6](https://www.live2d.com/eula/live2d-proprietary-software-license-agreement_en.html)
- The Framework can't be placed under a non-Live2D licence — [Open Software License §5.6–5.7](https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html)
- Expandable Applications need review, and free apps are generally ineligible — [Expandable](https://www.live2d.com/en/sdk/license/expandable/)
- Non-commercial libretro cores can't be used in sold or commercial products without approval — [libretro licences](https://docs.libretro.com/development/licenses/)
- libretro cores aren't safe to load twice in one process — [retro-rs README](https://github.com/JoeOsborn/retro-rs)
- Dolphin (GC/Wii) isn't viable even in EmulatorJS — [EmulatorJS cores](https://emulatorjs.org/docs4devs/cores)

### Inferences
- **Impossible, or not allowed:**
  1. An officially supported, bundled Cubism Core on Raspberry Pi. It is at most experimental, or the WASM Core under a native WASM runtime. Neither has been verified.
  2. An MIT-licensed Cubism Framework port.
  3. Bundling non-commercial cores in any monetised LATCH distribution.
  4. Two instances of the same libretro core in one process. Use a process per instance.
  5. Shipping Cubism Core and GPL cores combined in one process without a licence conflict. Use separate processes.
  6. Native Vulkan HW-render cores on macOS without MoltenVK.
- **Possible but hard:** zero-copy HW-rendered cores (N64/PSP) into wgpu, which is a per-OS interop path; readback is the fallback. Pi performance for 3D-era systems.
- **Tension with the "desktop bundles everything" decision:** it holds for GPL/MPL/zlib cores, with source offer and licence files. Two components should be user-fetched even on desktop, unless Live2D, or the decision to never monetise, says otherwise:
  - Cubism Core, for licence reasons;
  - the non-commercial cores.

### Gaps
- Live2D's answer on LATCH's classification is the single most decision-relevant unknown.
- Whether the current SDK package includes an experimental arm64 Core needs a hands-on download.


## Correction (2026-12-20, coordinator)

Open Live2D-compatible runtimes exist that need no Cubism Core: Ayagami (Rust + wgpu, MIT/Apache,
black-box reverse engineered, explicitly allows expandable apps; physics yes; expressions, poses,
motions not yet), Mocari (Rust, MIT, experiment), moc3-rs (Rust, Apache, partial), Mochi2D (TS,
MIT). Checked via GitHub's API on 2026-12-20. See the report's Live2D correction.
