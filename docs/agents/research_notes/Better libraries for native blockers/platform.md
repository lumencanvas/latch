# Better libraries and approaches for the remaining native-host platform blockers (late 2026)

Research date: 2026-12-20. I started from the earlier notes in `Native routes for browser only nodes/` (capture_location_motion.md, xr_agent_preview.md, emulator_live2d.md). Repository facts (licences, push dates, file lists, issue threads) come from the GitHub API through `gh`, and crate facts from the crates.io API, both queried this session. Apple facts come from Apple's documentation JSON and WWDC session pages. Anything marked "prior knowledge" was not re-checked this session.

## Live2D: motion3 / exp3 / pose3 playback, eye blink, breath and lip-sync on top of Ayagami

### Takeaway
Nothing clean and Rust-native does the animation layer today. Ayagami itself still lists expressions, poses and motions as TODO. Its own Godot plugin (MIT) only turns motion3 and exp3 into Godot Animation resources, and that code can't be reused outside Godot. Mocari has every missing feature, but its author says publicly that he decompiled Cubism Core with Ghidra and used the Cubism Framework source as a reference, so it is tainted and LATCH should not use it or read it. The best new option is Mochi2D (TypeScript) and Mochi2D-Native (C++ with a C API, prebuilt for macOS, Linux x64 and arm64, and Windows), both MIT and built through a documented clean room. They cover motions, expressions, pose, eye blink, breath, look, lip sync and motion sync. Both are about five weeks old and AI-written, and they have no adoption yet. The formats themselves are publicly specified by Live2D in the CubismSpecs repo, including the segment type codes. So the cleanest route is for LATCH to write its own small Rust animation layer from that spec, on top of Ayagami's `Pose` API.

### Cited Findings
**Ayagami (the plan of record)**
- `ayagami` and `ayagami-render` 0.2.1 are on crates.io, released 2026-12-17 under MIT OR Apache-2.0 (0.2.0 came out 2026-11-29). — [crates.io ayagami](https://crates.io/crates/ayagami), [crates.io ayagami-render](https://crates.io/crates/ayagami-render)
- The GitHub repo's licence field reads Apache-2.0, but the repo ships both LICENSE-MIT and LICENSE-APACHE, and the workspace Cargo.toml says `license = "MIT OR Apache-2.0"`. It has 430 stars and was last pushed 2026-12-15. — [AyagamiDev/ayagami](https://github.com/AyagamiDev/ayagami)
- The README TODO list, as of 2026-12-20:
  - Done: Physics engine, Godot component, SDK 5.3 features (advanced blend and offscreen rendering), screenshot tool.
  - Not done: Expression file support, Pose file (part linking) support, Motion file (animation) support, C-compatible API, GPU-compute mesh deform, full model validation.
  - The README says "The API is pretty unstable", that PRs are not accepted, and that development is "strictly using black-box reverse engineering only", with VTube Studio as the observation target.
  - — [Ayagami README](https://github.com/AyagamiDev/ayagami)
- The issue tracker (14 issues) has no issue or roadmap entry for motion, expression or pose playback. The two open issues are "render: Update wgpu to 30.0" (#14) and a web-demo idea (#13). The rest are closed rendering and load bugs. — [Ayagami issues](https://github.com/AyagamiDev/ayagami/issues?q=is%3Aissue)
- The physics engine is substantial (`ayagami/src/physics.rs`, 528 lines):
  - It loads physics3.json through `meta::Physics3`, including `EffectiveForces` gravity and wind, the physics dictionary and per-vertex pendulum settings.
  - It sub-steps to a minimum frame rate, has `settle()`, and exposes its input and output key sets.
  - It offers three presets. `compatible` emulates the reference implementation's quirks: gravity lookahead, angular-momentum loss, a rotation boost of 0.2 and a "BrokenRotation" X-input function. The source comments note one quirk "is not emulated". `useful` and `accurate` are the other two.
  - — [ayagami/src/physics.rs](https://github.com/AyagamiDev/ayagami/blob/main/ayagami/src/physics.rs)
- Ayagami's `meta::Model3` parses only `FileReferences` {Moc, Textures, Physics, DisplayInfo}. It doesn't parse model3's Motions, Expressions, Pose or Groups (EyeBlink/LipSync), so the host must read those itself. — [ayagami/src/meta.rs](https://github.com/AyagamiDev/ayagami/blob/main/ayagami/src/meta.rs)
- `ayagami::pose` is a parameter/part key-value map (`Key::Param`, `Key::Part`, with min, max and default). Values support `blend`, `add` and `multiply` with a weight, which is the hook an animation layer would write into. — [ayagami/src/pose.rs](https://github.com/AyagamiDev/ayagami/blob/main/ayagami/src/pose.rs), usage in [ayagami-gd/src/expression.rs](https://github.com/AyagamiDev/ayagami-gd/blob/main/src/expression.rs)

**Ayagami's Godot component (ayagami-gd)**
- MIT, 41 stars, last pushed 2026-12-17, depends on `ayagami = "0.2.1"`. Its features: import `.model3.json` as a PackedScene, import `.motion3.json` as Godot `Animation` resources, import `.exp3.json` expressions, and drive expressions with tweenable weights or grouped toggles. It needs a patched Godot 4.7.1/4.8 for correct blending. — [AyagamiDev/ayagami-gd](https://github.com/AyagamiDev/ayagami-gd)
- How it works:
  - `loader.rs::load_motion` turns each motion3 curve into a Godot BEZIER track, maps the `Loop` flag to Godot's LoopMode, and walks the segment array by type.
  - `AyagamiMotionMutator` is a Godot `AnimationPlayer` that blends its pose into the model at weight 1.0. Godot's animation system does the time evaluation.
  - `AyagamiExpressionMutator` applies exp3 tracks with ADD/MULTIPLY/OVERRIDE blend modes, scaled by weight.
  - It has no pose3, eye-blink, breath or lip-sync helpers, and no motion fades, priorities or queue.
  - — [ayagami-gd src/loader.rs](https://github.com/AyagamiDev/ayagami-gd/blob/main/src/loader.rs), [src/motion.rs](https://github.com/AyagamiDev/ayagami-gd/blob/main/src/motion.rs), [src/expression.rs](https://github.com/AyagamiDev/ayagami-gd/blob/main/src/expression.rs)

**Mocari (has all the features, but tainted)**
- `mocari` 0.4.3 (2026-12-11) is MIT, 60 stars, repo Eatgrapes/Mocari. Its README calls it "A pure Rust Live2D/Cubism runtime experiment". — [crates.io mocari](https://crates.io/crates/mocari), [GitHub Eatgrapes/Mocari](https://github.com/Eatgrapes/Mocari)
- What it contains:
  - JSON parsers for motion3 (fades, `AreBeziersRestricted`, user-data events), exp3, pose3, physics3, cdi3 and model3.
  - `MotionPlayer` and `MotionManager` with fade in/out using sine easing.
  - `EyeBlink`, `Breath`, `LookAt` and `LipSync` in `animation.rs`.
  - EyeBlink/LipSync group handling inside motion application.
  - — [Mocari src tree](https://github.com/Eatgrapes/Mocari/tree/main/src)
- **Provenance.** In issue #3, a downstream user asked how Mocari was built. The author answered: ".moc3 format: The implementation is based on analysis of the Live2D Cubism Core DLL, including decompilation and disassembly. I used Ghidra…". On physics: "I used the official Cubism Framework source as a reference". On other features: "Most of this work came from reverse-engineering Core, with some parts also using the official Framework source as a reference." — [Mocari issue #3](https://github.com/Eatgrapes/Mocari/issues/3)

**Mochi2D / Mochi2D-Native (new clean-room option)**
- **waifucave/Mochi2D** (TypeScript runtime with a WebGL renderer): MIT, created 2026-11-15, last pushed 2026-12-10, 2 stars.
  - It claims `.moc3` versions 1–6, motions, expressions, physics, pose, eye blink, breath, look, lip sync, motion sync (`.motionsync3.json`), a PixiJS v8 display object, an MCP server and a headless CLI.
  - It claims conformance against "Live2D's Cubism SDK runtime" on its own catalogue: animation 104/104 pass (93 bit-exact), static evaluation 604/604, renders 54/54. The README says: "These are test results, not a certification by anyone."
  - The README says: "Most of this code was written by AI coding agents (Anthropic's Claude)… Copyright may not subsist in every part of it."
  - — [waifucave/Mochi2D](https://github.com/waifucave/Mochi2D)
- **waifucave/Mochi2D-Native** (C++ runtime with a C API, `mochi2d.h`): MIT, 0 stars, release v0.10.0 on 2026-11-24.
  - Prebuilt packages: linux-x64, **linux-arm64**, macos-universal (13.3+) and windows-x64. It ships shared and static libraries.
  - "Work in progress. In place:" moc3 read/validate/write (v1–6), evaluation, motions and motion queue, expressions, physics, pose, eye blink, breath, look, lip sync from WAV or live samples, motion sync, hit tests.
  - Rendering: OpenGL, Vulkan, Metal and D3D11 backends that draw into the host's command buffer or texture, plus a software rasterizer.
  - — [waifucave/Mochi2D-Native](https://github.com/waifucave/Mochi2D-Native)
- **Clean-room process (CLEANROOM.md).** There are three roles: Coordinator, Research side and Implementation side.
  - The research side "may see" Live2D's public docs and specs, "the Framework's published source code, which it may read and never copies, and Cubism Core, which it only runs through its public API".
  - It is "forbidden" from decompiling or disassembling.
  - The implementation side receives only reviewed specs "in its own words", with Live2D identifiers and code removed.
  - — [Mochi2D CLEANROOM.md](https://github.com/waifucave/Mochi2D/blob/main/CLEANROOM.md)

**Other projects checked**
- **SakuraMotion/PurismCore:** MIT, plain C99, created 2026-06-03, last pushed 2026-08-21, 64 stars. It claims to be a drop-in API/ABI-compatible reimplementation of Cubism Core (ABI 5 or 6), with prebuilt libraries for Windows, Linux x86_64/arm64, macOS and WASM. It replaces Core only, not the Framework (motions and so on). Its README makes no provenance statement. — [SakuraMotion/PurismCore](https://github.com/SakuraMotion/PurismCore)
- **pixi-live2d-display:** MIT, last pushed 2024-08-20. Its Cubism 4 support comes from a git submodule of `guansss/CubismWebFramework`, a fork of Live2D's Framework, and it needs the user to supply Cubism Core. Its motion code for Cubism 4 is therefore the Framework's, not independent. — [guansss/pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) (.gitmodules and README)
- **Rust data-type crates:** `vtubing/motion3` (MIT, 2023) provides serde types for motion3.json, and `moc3` 0.1.0 (MIT, 2023, vtubing/orphism) reads .moc3. Both are tiny and stale. — [vtubing/motion3](https://github.com/vtubing/motion3), [crates.io moc3](https://crates.io/crates/moc3)

**Is the format documented?**
- Live2D publishes **Live2D/CubismSpecs**, with JSON Schemas and prose for model3, motion3, exp3, pose3, physics3, cdi3, userdata3 and motionsync3. It was last updated 2026-11-05. The repo has no LICENSE file (the GitHub API returns no licence). — [Live2D/CubismSpecs](https://github.com/Live2D/CubismSpecs)
- The motion3.json spec documents:
  - the Meta fields (Duration, Fps, Loop, AreBeziersRestricted, FadeInTime/FadeOutTime and the counts);
  - curve `Target` (Model / Parameter / PartOpacity), `Id`, optional per-curve FadeIn/FadeOut, and UserData {Time, Value};
  - the **segment encoding**: "Curves are made up of points and segment identifiers packed into a single flat array". The identifiers are 0 linear, 1 cubic bézier, 2 stepped and 3 inverse-stepped. Each curve starts with the first point, so the first identifier is the third number. A linear or stepped identifier is followed by one point, a bézier by three (P1, P2, P3).
  - — [CubismSpecs motion3.json.md](https://github.com/Live2D/CubismSpecs/blob/master/FileFormats/motion3.json.md)
- The exp3 spec gives `Blend` as an enum of `Add`, `Multiply` and `Overwrite`. The pose3 spec defines FadeInTime and groups of switching parts with linked part IDs. — [exp3.json.md](https://github.com/Live2D/CubismSpecs/blob/master/FileFormats/exp3.json.md), [pose3.json.md](https://github.com/Live2D/CubismSpecs/blob/master/FileFormats/pose3.json.md)
- Live2D's SDK manual page on motion covers API usage only, not the file format. It notes that the Framework ignores the file's Loop flag. It was updated 2026-01-29. — [docs.live2d.com About Motion](https://docs.live2d.com/en/cubism-sdk-manual/motion/)
- Live2D documents that heavily manipulated Bezier handles may not reproduce in the Native/Web SDKs, and that the "SDK (Unity)" target restricts handles to 1/3 and 2/3 along the time axis. This is the meaning of AreBeziersRestricted. — [docs.live2d.com reproducibility of motion3.json](https://docs.live2d.com/en/cubism-sdk-manual/reproducibility-motion3-json)

### Inferences
- **Recommended path: write `latch-live2d-anim` in Rust from the CubismSpecs documents, on Ayagami's `Pose`.** The spec gives everything needed to parse and sample curves. The parts it doesn't specify are runtime *policy*:
  - fade easing shape;
  - priority and queue rules;
  - how per-curve fades combine with motion fades;
  - pose3 fade arithmetic;
  - blink timing;
  - breath waveform.
  
  These are small and can be designed and tuned by observing behaviour, the same black-box method Ayagami uses. Don't read Mocari, the Cubism Framework or pixi-live2d-display's cubism submodule while writing it.
  - Eye blink and breath are simple parameter generators: a random-interval blink envelope on model3's EyeBlink group, and summed sines on chosen parameters.
  - Lip sync means writing an audio RMS (or a viseme analysis) to model3's LipSync group IDs.
- **Mochi2D-Native is the fastest drop-in** if LATCH accepts C++ through FFI. It has a C API, prebuilt linux-arm64 for the Pi, and covers motion, expression, pose, blink, breath and lip sync. LATCH could also use only its animation layer, applying parameter values to Ayagami, if the API separates the two (unverified).
  - Risks: five weeks old, 0 stars, AI-authored with an explicit note that copyright may not subsist, and a single maintainer.
  - Its clean room is weaker than Ayagami's. Its research side read the Framework source and ran Cubism Core, which means someone accepted Live2D's SDK terms. Ayagami observed only VTube Studio. This is my reading of CLEANROOM.md, not legal advice.
  - Mochi2D (TS) is MIT and readable as a *behavioural reference* for a Rust re-implementation, but copying its code means porting MIT code (attribution required), and it inherits the same provenance questions.
- **PurismCore** offers a different trade: an open drop-in for Cubism Core, so the official-Framework-style approach would work on a Pi. But the Framework itself is Live2D OSL code, so this doesn't solve the motion layer under MIT.
- **Mocari:** don't depend on it, vendor it or read it, despite its MIT tag. Its author has stated Ghidra decompilation of Core (which Live2D's licence forbids for licensees) and use of Framework source.

### Gaps
- I did not check whether Mochi2D-Native's C API lets the animation layer (motion queue, expressions, pose) write into an external parameter array, which is what using it with Ayagami's deformer would need.
- I found no maintainer statement from Ayagami (Hoshino Lina) on when, or whether, motion, expression or pose support will land. The README TODO is the only signal.
- CubismSpecs has no LICENSE file, so its terms for copying schema text are unclear. Implementing a format from a public spec is normally fine; this is not legal advice.
- No independent check of Mochi2D's conformance claims.

## Device motion on Apple Silicon Macs without root, and maintained phone-sensor relays

### Takeaway
No root-free way to read the MacBook's built-in IMU has turned up in 2026. Every known reader (macimu, MacSense, the Go port) needs sudo, and Apple offers no entitlement for it. The real improvement is `CMHeadphoneMotionManager`, which is officially available on **macOS 14.0+**. It gives full CMDeviceMotion data (attitude, rotation rate, user acceleration, gravity) from AirPods and Beats headphones that support it, behind an `NSMotionUsageDescription` prompt, and works from Rust through `objc2-core-motion`. For phones, LATCH doesn't need to build its own page:
- Android: the GPL-3.0 **SensorServer** app (v7.2.1, 2026-05) exposes every sensor plus GPS over WebSocket JSON.
- iOS: OSC senders (GyrOSC, GyroOSC, LH XYZ) and HTTP/UDP/MQTT senders (SensorLog, Sensor Logger, Sensor Sender).
- Both: **phyphox** (v1.3.0, 2026-12-03) has a documented REST remote interface, polled, not streamed.

### Cited Findings
- Apple's docs list CMHeadphoneMotionManager on iOS 14.0, iPadOS 14.0, Mac Catalyst 14.0, **macOS 14.0** and watchOS 7.0. Abstract: "An object that starts and manages headphone motion services." — [Apple doc JSON: CMHeadphoneMotionManager](https://developer.apple.com/tutorials/data/documentation/coremotion/cmheadphonemotionmanager.json), [Apple docs page](https://developer.apple.com/documentation/coremotion/cmheadphonemotionmanager)
- `objc2-core-motion` 0.3.2 (2025-10-04, Zlib OR Apache-2.0 OR MIT) and `objc2-io-kit` 0.3.2 exist. — [crates.io objc2-core-motion](https://crates.io/crates/objc2-core-motion), [crates.io objc2-io-kit](https://crates.io/crates/objc2-io-kit)
- Mac built-in IMU: every 2026 source says reading AppleSPUHIDDevice needs root. The sensor is on vendor usage page 0xFF00 (usage 3 is the accelerometer, 9 the gyroscope). — [PyPI macimu](https://pypi.org/project/macimu/), [sesamedisk 2026 guide](https://sesamedisk.com/access-mems-accelerometer-apple-silicon/)
- MacSense's README also lists "`sudo` access (required for sensor reads)" and runs everything under sudo. — [JorenSix/MacSense](https://github.com/JorenSix/MacSense)
- **SensorServer (Android):** GPL-3.0, 456 stars, release v7.2.1 on 2026-05-24, on F-Droid. It exposes all sensors, GPS and touch to multiple WebSocket clients at `ws://<ip>:<port>/sensor/connect?type=<sensor type>` as JSON float arrays. Sibling apps do the same over MQTT (SensorSpot) and UDP (SensaGram). — [UmerCodez/SensorServer](https://github.com/UmerCodez/SensorServer)
- **phyphox:** GPL-3.0 apps for Android and iOS, both at v1.3.0 (2026-12-03). The remote interface `/get` returns JSON `{"buffer":…, "status":…}`, and there is an OpenAPI reference. Clients poll it; I found no WebSocket or SSE stream. A client author warns that keep-alive "will break Phyphox". — [phyphox remote-interface communication](https://phyphox.org/wiki/index.php/Remote-interface_communication), [API reference](https://phyphox.org/docs/remote-interface/api-reference/), [pgaskin gist](https://gist.github.com/pgaskin/85402391313e868c66618439cbc70e8d), [phyphox-android releases](https://github.com/phyphox/phyphox-android)
- **iOS senders (App Store listings, developer claims only):**
  - GyrOSC sends gyro, accelerometer, compass, GPS, quaternion and rotation matrix over OSC — [GyrOSC](https://apps.apple.com/us/app/gyrosc/id418751595)
  - GyroOSC sends OSC over UDP or TCP — [GyroOSC](https://apps.apple.com/ca/app/gyroosc/id6753916733)
  - LH XYZ sends OSC at 200 Hz — [LH XYZ](https://apps.apple.com/app/id676800278)
  - SensorLog streams over TCP/UDP or HTTP, with HTTP only in the foreground — [SensorLog](https://apps.apple.com/us/app/sensorlog/id388014573)
  - Sensor Logger streams via socket.io or HTTP — [Sensor Logger](https://apps.apple.com/ca/app/sensor-logger-stream-sensor-data-to-your-server/id1200504481), with tools and samples in [awesome-sensor-logger (MIT, last pushed 2026-12-07)](https://github.com/tszheichoi/awesome-sensor-logger)
  - Sensor Sender streams over MQTT, HTTP or UDP — [Sensor Sender](https://apps.apple.com/mm/app/sensor-sender/id6758944562)

### Inferences
- **Mac:** add "Headphone motion (AirPods)" as a native Device Motion source on macOS 14+. It maps directly to DeviceOrientation (attitude) and DeviceMotion (rotationRate, userAcceleration plus gravity). The host needs a bundled .app with `NSMotionUsageDescription` (prior knowledge, consistent with Apple's privacy-key model). It measures head motion, not laptop motion, which suits installations and VJ head-tracking.
- **Built-in IMU** stays an opt-in experimental source. The only clean non-sudo design is a separate privileged helper installed as an SMAppService launch daemon (admin approval once) that publishes samples over XPC or a socket. I found no project that does this. It's heavy for an undocumented sensor.
- **Phone relay:** LATCH doesn't need to write and host its own HTTPS phone page:
  - Read OSC natively (LATCH already bridges OSC through CLASP). That covers GyrOSC, LH XYZ, GyroOSC and TouchOSC (prior knowledge: TouchOSC sends accelerometer/gyro/compass) on iOS.
  - Add a WebSocket client source for SensorServer on Android.
  - Consuming these over the network doesn't pull their GPL into LATCH, because they are separate apps.
  - None of this needs HTTPS or the iOS DeviceMotion permission tap, which removes the main pain of the web-page relay.
- Keep the web page as the zero-install fallback.

### Gaps
- I did not verify ZIG SIM's 2026 status (iOS/Android, OSC/UDP/JSON, ARKit data); no source fetched.
- I did not confirm whether CMHeadphoneMotionManager on macOS needs any entitlement beyond `NSMotionUsageDescription`, or whether it works from a non-bundled CLI binary.
- I did not confirm whether the AppleSPU HID device becomes readable when the process holds Input Monitoring TCC permission, instead of root. No source tested it.

## XR from a Mac host: Apple's macOS 26 remote immersive rendering vs OpenXR-on-macOS runtimes vs WebXR

### Takeaway
Yes, there is now an official Apple API. Since **macOS 26**, `RemoteImmersiveSpace` (SwiftUI) plus Compositor Services `LayerRenderer` / `cp_layer_renderer_t` (available on macOS 26) lets a Mac app render Metal frames that the system streams to a Vision Pro. ARKit world tracking (device pose) runs on the Mac through a remote-device identifier. Only full and progressive immersion are supported, not mixed or passthrough. A Rust/wgpu app can use it: the C API hands back Metal textures, which wgpu's Metal backend can wrap through hal. The scene itself must be declared in SwiftUI, so LATCH needs a small Swift shim. A brand-new MIT Rust crate family, **wxr** (2026-12), already layers one session API over OpenXR (wgpu Vulkan on Windows/Linux), WebXR and CompositorServices, but its Apple backend is visionOS-only and unpublished. For Quest-class headsets from a Mac, OXRSys and OpenXR OSX are still the only routes, both unofficial.

### Cited Findings
- `RemoteImmersiveSpace` is listed as macOS 26.0 only: "A scene that presents its content in an unbounded space on a remote device… a container for compositor content that your macOS app presents on a user's chosen visionOS device." — [Apple doc JSON RemoteImmersiveSpace](https://developer.apple.com/tutorials/data/documentation/swiftui/remoteimmersivespace.json), [docs page](https://developer.apple.com/documentation/swiftui/remoteimmersivespace)
- `LayerRenderer` and the C type `cp_layer_renderer_t` are available on **macOS 26.0** and visionOS 1.0. — [LayerRenderer JSON](https://developer.apple.com/tutorials/data/documentation/compositorservices/layerrenderer.json), [cp_layer_renderer_t JSON](https://developer.apple.com/tutorials/data/documentation/compositorservices/cp_layer_renderer_t.json)
- WWDC25 session 294:
  - "ARKit and the world tracking provider are now available on macOS". `RemoteDeviceIdentifier` is passed to `ARKitSession(device:)`.
  - "On Mac, only the progressive and full immersion styles are supported."
  - The user accepts the connection on Vision Pro.
  - Input is the Mac's own devices (keyboard, mouse, Game Controller), plus pinch events through `onSpatialEvent`.
  - "All the APIs I have explained have native equivalents in C. The C types for the Compositor Services framework start with the 'cp' prefix". The ARKit C path is `ar_session_create_with_device`.
  - "you can also create SwiftUI scenes from an existing AppKit or UIKit app."
  - Hand tracking on the Mac path isn't mentioned.
  - — [WWDC25 session 294](https://developer.apple.com/videos/play/wwdc2025/294/)
- Apple forum confirmation: there is no mixed immersion or RealityKit on RemoteImmersiveSpace; it is Metal only. — [Apple forums #787528](https://developer.apple.com/forums/thread/787528)
- WWDC26 session 286, "Use foveated streaming to bring immersive content to visionOS":
  - The visionOS 26.4 FoveatedStreaming framework streams from a CloudXR server, and "visionOS automatically sends input data, like hands, controller positions".
  - The server side is NVIDIA CloudXR Runtime, an OpenXR runtime from NGC that needs an NVIDIA account and NVIDIA RTX, so not a Mac. The client Swift package is open source.
  - — [WWDC26 session 286](https://developer.apple.com/videos/play/wwdc2026/286/), [NVIDIA CloudXR for Apple platforms](https://developer.nvidia.com/topics/ai/xr/cloudxr/apple-platforms)
- **wxr / wxr-openxr / wxr-render** 0.1.2 (MIT, published 2026-12-15/16, 0 stars, about 13–43 downloads):
  - "An XR core: one session vocabulary, with a backend for each platform and a renderer behind wgpu."
  - `wxr-openxr` covers OpenXR sessions and Vulkan interop on Windows and Linux and depends on `openxr ^0.22`, `wgpu ^30` and `ash ^0.38`.
  - `wxr-webxr` covers WebXR in a wasm browser.
  - `wxr-apple` covers "CompositorServices, Metal, ARKit and Game Controller on visionOS. Source-only for now", because the needed visionOS bindings aren't in the published `objc2-ar-kit`.
  - The README says it is experimental.
  - — [aliciaworks/wxr](https://github.com/aliciaworks/wxr), [crates.io wxr-openxr](https://crates.io/crates/wxr-openxr)
- **bevy_mod_openxr** 0.6.0 (2026-06-20) depends on bevy 0.19, wgpu 29, openxr 0.21.1 and ash 0.38, and remains Bevy-bound. **openxr** 0.23.0 came out 2026-12-06. — [crates.io bevy_mod_openxr](https://crates.io/crates/bevy_mod_openxr), [crates.io openxr](https://crates.io/crates/openxr)
- OXRSys (MPL-2.0, XR_KHR_metal_enable, streams to Quest, Pico and Vision Pro, no tagged releases) and OpenXR OSX remain the unofficial Mac OpenXR runtimes. — [demonixis/OXRSys](https://github.com/demonixis/OXRSys), [Skarredghost 2026-05-07](https://skarredghost.com/2026/05/07/openxr-osx-vr-mac/)

### Inferences
- **For Vision Pro from a Mac, use Apple's path.** Build a thin Swift package with an NSApplication-hosted SwiftUI `RemoteImmersiveSpace` and a `CompositorLayer`. Hand the `cp_layer_renderer_t` and `ar_device_t` to Rust through a C ABI. In Rust:
  - query the frame and drawable through the cp_* C API;
  - wrap each drawable's color and depth `MTLTexture` with wgpu-hal Metal (`texture_from_raw`, then `create_texture_from_hal`);
  - render both views, and present through the cp drawable on the same `MTLCommandQueue` that wgpu uses.
  
  This keeps rendering in wgpu, with no OpenXR involved. The wgpu device must share the MTLDevice that Compositor Services expects (inference; check that `cp_layer_renderer_get_device`-style accessors exist).
- **One LATCH XR trait, two backends:** `openxr` plus wgpu Vulkan on Windows and Linux (reference `wxr-openxr` or philpax's example), and Compositor Services on macOS 26 for Vision Pro. wxr already models this split. Watch it, or contribute a macOS backend, but don't depend on a crate a few days old.
- **Quest from a Mac** remains unofficial (OXRSys or OpenXR OSX). WebXR on Quest Browser over CLASP is still the most robust answer for Quest owners on Macs.
- Hand tracking on the Mac remote path is unconfirmed. Plan on world-tracking pose plus pinch spatial events only.

### Gaps
- I didn't confirm whether ARKit's HandTrackingProvider works through a remote device on macOS 26 or 27.
- I didn't verify whether macOS 27 (WWDC26) extended RemoteImmersiveSpace with mixed immersion, hands or USB. The visionOS 27 session (WWDC26 287) wasn't fetched.
- I found no existing Rust project driving RemoteImmersiveSpace from wgpu.

## Screen capture on macOS 15/26 without the monthly re-prompt

### Takeaway
Yes. Apple DTS names exactly two ways to avoid the Sequoia "bypass the system private window picker" alert, which is the recurring monthly re-confirmation:
1. Present the system picker, `SCContentSharingPicker`.
2. Get the `com.apple.developer.persistent-content-capture` entitlement, which needs Apple's approval and is meant for VNC/screen-sharing apps.

LATCH should make the picker the default. The best Rust wrapper is `screencapturekit` 12.0.2 (doom-fish, MIT/Apache, 2026-12-09), which wraps the picker (sync, async and an observer API) and has feature gates up to `macos_26_0`.

### Cited Findings
- Quinn "The Eskimo!" (Apple DTS), accepted answer, Oct 2024: "AFAIK there are two ways to avoid that alert: Via the Persistent Content Capture (`com.apple.developer.persistent-content-capture`) entitlement… specifically intended for screen sharing products. Present the system picker UI, `SCContentSharingPicker`. This lets the user choose what they want your app to access on a case-by-case basis." — [Apple forums #765103](https://developer.apple.com/forums/thread/765103)
- The entitlement is macOS 14.4+: "indicates whether a Virtual Network Computing (VNC) app needs persistent access to screen capture… request permission to use it by submitting the form." — [Apple doc JSON persistent-content-capture](https://developer.apple.com/tutorials/data/documentation/bundleresources/entitlements/com.apple.developer.persistent-content-capture.json)
- Background: Sequoia's re-prompt is monthly, with no prompt after restart or logout. — [TidBITS 2024-08-19](https://tidbits.com/2024/08/19/apple-reduces-excessive-sequoia-permission-requests-shifts-to-monthly), [9to5Mac](https://9to5mac.com/2024/08/14/macos-sequoia-screen-recording-prompt-monthly/)
- SCContentSharingPicker availability: macOS 14.0, Mac Catalyst 18.2. The doc JSON also lists iOS, iPadOS, tvOS and visionOS 27.0, which suggests it arrives on those in 2026 releases. — [Apple doc JSON SCContentSharingPicker](https://developer.apple.com/tutorials/data/documentation/screencapturekit/sccontentsharingpicker.json)
- `screencapturekit` 12.0.2 (2026-12-09/10, MIT OR Apache-2.0):
  - Features: `async`, `macos_13_0`, `macos_14_0`, `macos_14_2`, `macos_14_4`, `macos_15_0`, `macos_15_2`, `macos_26_0`.
  - The picker API is `SCContentSharingPicker::show(&config, |outcome| …)`, plus `add_observer` and `present()` for persistent picker events and `AsyncSCContentSharingPicker::show`.
  - 12.0.x fixed Swift-runtime rpath launch failures on Apple Silicon.
  - — [crates.io screencapturekit](https://crates.io/crates/screencapturekit), [README](https://github.com/doom-fish/screencapturekit-rs), [CHANGELOG](https://github.com/doom-fish/screencapturekit-rs/blob/main/CHANGELOG.md)
- `objc2-screen-capture-kit` 0.3.2 (2025-10-04) is the raw-binding alternative. — [crates.io](https://crates.io/crates/objc2-screen-capture-kit)

### Inferences
- Use the picker for every user-initiated capture, which is also the getDisplayMedia-equivalent UX. Use `add_observer` and `present()` so a re-pick updates the running stream.
- Headless or kiosk capture with no picker interaction can't avoid the monthly alert without the VNC entitlement, which Apple is unlikely to grant to a creative tool. Document it as a limitation.

### Gaps
- DTS hedged with "AFAIK". I found no Apple doc that states the picker exemption outright, and I didn't confirm the macOS 26 behaviour. Test on hardware.
- I didn't confirm whether a picker-granted session also skips the first-run Screen Recording TCC prompt.

## Location on Linux and Raspberry Pi: beyond GeoClue + BeaconDB

### Takeaway
Nothing clearly better exists, only complements:
- **gpsd** for a Pi with a GPS module. The Rust clients are old but the protocol is stable JSON.
- **BeaconDB** is still the only open Wi-Fi geolocation database. It is MLS-compatible and online-only, and has no data dumps yet, so offline Wi-Fi geolocation isn't possible today.
- **Offline IP geolocation** with an MMDB file read by `maxminddb` 0.34 (ISC). DB-IP Lite (CC BY 4.0, monthly, city-level, no account) is the better-licensed free database. GeoLite2 needs an account and licence key and has a delete-within-30-days rule.

### Cited Findings
- BeaconDB's geolocate endpoint (`https://api.beacondb.net/v1/geolocate`) is "compatible with MLS/Ichnaea's API". "data dumps currently aren't available", but future "obfuscated data dumps will be published under a public domain license". It asks clients to set a user agent. — [beacondb.net](https://beacondb.net/)
- DB-IP IP to City Lite: CC BY 4.0, attribution required (with a link back for web apps), updated monthly (December 2026 release current). Accuracy index 77 against 96 for the paid database. MMDB (119.5 MB) and CSV, 7,524,275 records. — [DB-IP City Lite](https://db-ip.com/db/download/ip-to-city-lite)
- GeoLite2 needs a MaxMind account and licence key, carries the GeoLite EULA, and requires that "you must delete GeoLite databases within 30 days of a new release". Accuracy radius runs from a few km to 1000 km. — [MaxMind GeoLite2](https://dev.maxmind.com/geoip/geolite2-free-geolocation-data/)
- Crates:
  - `maxminddb` 0.34.0 (2026-12-14, ISC) — [crates.io](https://crates.io/crates/maxminddb)
  - `gpsd_proto` 1.0.0 (2023-11, Apache-2.0) — [crates.io](https://crates.io/crates/gpsd_proto)
  - `gpsd_client` 0.1.5 (2024-06, MIT) — [crates.io](https://crates.io/crates/gpsd_client)
  - `wifi_scan` 0.7.3 (2026-05, Apache-2.0) — [crates.io](https://crates.io/crates/wifi_scan)

### Inferences
- Use a layered Linux provider:
  1. gpsd, if a TPV fix is available on localhost:2947 (best on a Pi with a GNSS HAT, metre-level);
  2. GeoClue2 over D-Bus (with BeaconDB behind it);
  3. LATCH's own BeaconDB query from a `wifi_scan` or NetworkManager scan, if GeoClue is absent (common on Pi OS Lite kiosks), with a LATCH user agent;
  4. offline DB-IP Lite MMDB for a city-level fix;
  5. a manual lat/lon control, which is often the right answer for fixed installations.
- Shipping DB-IP Lite in the bundle is allowed with attribution. 120 MB is large, so make it a downloadable asset instead.

### Gaps
- I did not check the current GeoClue release's default Wi-Fi source (the earlier note found the NEWS page behind bot protection).
- I did not check IPinfo Lite or IP2Location LITE licence terms.

## Rust libretro frontends and OpenXR+wgpu helper crates that save work

### Takeaway
- **libretro:** there is still no reusable library-quality Rust frontend crate. The pieces that save work:
  - `gisst-rust-libretro-sys` 0.4.2 (MIT, 2026-11, bindgen of libretro.h);
  - `retro-rs` 0.7.1 (Apache-2.0, 2026-12-12, a minimal frontend for agents);
  - **romi** (MIT, 2026-11), a complete terminal libretro frontend whose source handles OpenGL HW-render cores via EGL, save states, core options, remaps and audio. It is Linux-only and an app, not a library, but it is a good MIT reference to read and borrow from.
  - `librashader` 0.12.1 offers RetroArch shader presets with a wgpu runtime, under MPL-2.0 OR GPL-3.0.
- **OpenXR+wgpu:** `wxr-openxr` (MIT, 2026-12) is the first non-Bevy crate that does the openxr-to-wgpu-30 Vulkan interop, but it is days old. `bevy_mod_openxr` 0.6 is still tied to Bevy and wgpu 29.

### Cited Findings
- `gisst-rust-libretro-sys` 0.4.2 (2026-11-07, MIT, repo joeosborn/rust-libretro) provides "libretro API bindings generated via bindgen". The older `rust-libretro-sys` 0.3.2 dates from 2023 and `libretro-rs` from 2021. — [crates.io gisst-rust-libretro-sys](https://crates.io/crates/gisst-rust-libretro-sys), [rust-libretro-sys](https://crates.io/crates/rust-libretro-sys)
- `retro-rs` 0.7.1 (2026-12-12) is Apache-2.0 per crates.io. The earlier note didn't record its licence. — [crates.io retro-rs](https://crates.io/crates/retro-rs)
- **romi** 0.6.4 (MIT, 5 stars, last pushed 2026-11-06):
  - "a libretro frontend and game library: it runs emulator cores itself", with sound, saves, ten save-state slots, RetroAchievements, and RetroArch core, BIOS and remap compatibility.
  - "Cores marked GPU above draw with OpenGL and need libEGL; Vulkan-only renderers won't". It runs on Linux x86_64/aarch64 only.
  - Source modules include `emu/libretro.rs`, `emu/gl.rs`, `emu/audio.rs`, `emu/savestate.rs`, `emu/options.rs` and `emu/remap.rs`.
  - — [TitaniteScale/romi](https://github.com/TitaniteScale/romi), [crates.io romi](https://crates.io/crates/romi)
- `librashader` and `librashader-runtime-wgpu` 0.12.1 (2026-10-11) are licensed MPL-2.0 OR GPL-3.0-only. — [crates.io librashader](https://crates.io/crates/librashader)
- `tetanes` 1.0.0 (2026-11-24) is a wgpu NES emulator. — [crates.io tetanes](https://crates.io/crates/tetanes)
- `wxr-openxr` 0.1.2 (MIT) depends on `openxr ^0.22`, `openxr-sys ^0.14`, `ash ^0.38` and `wgpu ^30`, and its role is "OpenXR sessions and Vulkan interop on Windows and Linux". `wxr-render` is to "Import native images as wgpu textures and draw a frame". — [crates.io wxr-openxr](https://crates.io/crates/wxr-openxr), [aliciaworks/wxr](https://github.com/aliciaworks/wxr)
- `bevy_mod_openxr` 0.6.0 (2026-06-20) depends on bevy/bevy_render 0.19, wgpu/wgpu-hal 29 and openxr 0.21.1. — [crates.io bevy_mod_openxr](https://crates.io/crates/bevy_mod_openxr)
- Other wgpu+OpenXR Rust codebases to read: rsaber 0.8.0 (a Beat Saber clone with a PCVR crate) and tomori-client-quest 0.2.0 ("built with OpenXR and wgpu"). — [crates.io search openxr wgpu](https://crates.io/search?q=openxr%20wgpu)

### Inferences
- **libretro:** build LATCH's frontend on `gisst-rust-libretro-sys` plus `libloading`. Read romi's `emu/` modules (MIT, so code can be adapted with attribution) for HW-render GL context, save states, options v2 and remap handling. On macOS the GL route needs CGL or ANGLE instead of EGL; romi doesn't cover that.
  - Using `librashader` for CRT shaders means MPL-2.0, which is file-level copyleft and compatible with an MIT host if its files stay unmodified or shared.
- **OpenXR:** copy the pattern rather than take a dependency. wxr-openxr's interop against wgpu 30 is the most current reference. Pin to it only if it gains users and releases.

### Gaps
- I didn't read romi's or wxr-openxr's source to verify code quality or how complete the interop is.
- I didn't check whether `gisst-rust-libretro-sys` tracks the latest libretro.h (core options v2, HW render context negotiation).
