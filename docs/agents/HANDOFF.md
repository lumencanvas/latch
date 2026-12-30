# LATCH — Session Handoff Log

Running log of work sessions, newest first. Each entry: what changed, current state,
and what's open. The dated audits are beside this file; the ones from before December are in
`archive/`. The plan is `plans/RUST_CORE_EVERYWHERE_2026-12-25.md`.

---

## Where it stands (keep this current; last written 2026-12-30)

**It's live.** PR #33 merged `rust-rework` into `main` on 2026-12-28 (`7fbf9157`, a merge commit, so the hashes in this log
still lead somewhere), at his word: "get this live if its ready, ill test thermal printer and phone control via live".
latch.design and latch.design/docs run it. **Work from `main` now**, on a branch and a PR for each concern; `rust-rework` is
done with.
- *To go back:* publish the deploy of `810f682f` again in Netlify. Saved flows survive it: an older LATCH reads and writes the
  newer database (version 3 to 4, one table more; tried in Chrome).
- #70, #71 and #72 are closed: their fixes and tests came with the merge.

**Next, in order:**
1. **His tests on the live site**: the thermal printer on the core, the phone remote on a real phone, Map mode with a
   MIDI controller. Fix what they show first.
2. **1.22.2 has the native vision tasks beside the frame** (`latch-host-mediapipe`'s `beside.rs`, the page's pacing): they ran on
   the frame's thread, so 1.22.1, which really looks, played Merry Main Street slowly. The same show on his Mac, busy, three
   alternating rounds with a drawn person as a live camera, median fps: four people 18 to 47, one person 21 to 46.

   **1.22.1 is 1.22.0 with cameras' clocks** (#85) and the three newest tutorial flows (#83). He exported Merry Main Street
   and it didn't react to him: the native host's `video_time` answered only for video files, so Pose with Max People above
   1 looked at a camera once. Tests with `--camera <file>` can't show this kind of fault, as a file has a clock. A game's or
   another program's picture (Emulator, Syphon, Spout) still gives a native host's services no frame to look at.

   **1.22.0** was published 2026-12-29 (tag `v1.22.0` on `7852a167`). Tried on its Apple silicon file:
   signed and notarized; its 124 examples play (offline, with a pretend camera; the errors are the missing models, devices
   and network); an app its player exported is notarized and plays at 60 fps. From latch.design in Chrome, a Mac export is
   one signed app too, and plays. Macs on 1.21.1 are offered it. On a busy Mac it ran the heaviest examples as fast as
   1.21.1 did, side by side.
   - *Mac exports are one signed file* (#79). The flow goes in the notarized player's `Contents/PkgInfo`, and Apple's seal
     holds. The trial (`v1.22.0-rc.1`, since deleted) passed `codesign --verify --deep --strict` and `spctl`, played at 51
     fps, and 38 sample flows ran in it. Apple doesn't document this, so the old way stays as the fallback. All Mac shows
     share one identity, icon and set of permissions; one asks once before it plays on a Mac that hasn't seen it.
   - *CLASP video* (#80) had never worked past the first Play. *Hand and face skeletons* (#81) are drawn again.
   - **The docs** (#82, live) follow Diátaxis and are light by default. #83 (live) has them in smaller steps: 14 lessons, a picture
     at nearly every one, `docs/guide/words.md` for the words, and the Ink Mandala on the front page. Air painting shows a
     hand alone, at his word. Each lesson's flow is in `flow-snippets-tutorials.ts`, and a test keeps the two in step.
     Nobody has followed them with a real camera or two computers.
   - *Found, not fixed:* the Keyboard node hears no keys while it's off screen; the Synth's NOTE shows its control's note,
     not the one playing.
   - *Rust leftovers are cleared* (`native/target`, `player`, `vectors`, `pixels`). Before `cargo test`, record the vectors
     again: `LATCH_VECTORS=$PWD/native/vectors npm run test:unit`.

   *1.21.1* was published 2026-12-29 (#77, tag `v1.21.1`). Tried on its Apple silicon file: signed and
   notarized; a flow saved by 1.21.0 opens and plays; all 111 examples play; the Share menu, and an app the bundled player
   exported, work. Macs on 1.21.0 are offered `LATCH-mac-<chip>.zip`, not a player part. *1.21.0* (2026-12-28, #73) had more tries:
   signed and notarized; a flow and a sealed MQTT password saved by 1.20.1 open and log in; all 111 examples play; Play
   natively and Export App work. Twelve examples both versions have run as fast or faster (Frutiger Aero 55 to 60 fps). The
   heaviest, Merry Main Street, runs at 48 to 57. The Intel Mac's app was only checked for its signature, and nobody
   has opened the full Windows or Linux app. A desktop app rolled back to 1.20.1 can't read the connection passwords the new
   one sealed: they'd be typed again. *The next release:* a `v*` tag builds a draft; try its files, then
   `gh release edit <tag> --draft=false --latest`. Macs then update themselves.
3. **Export App in the browser** (he asked, 2026-12-29; `src/renderer/services/exportApp`). The page fetches the released player
   in parts, puts the flow in it, signs a Mac's app itself (`macSignature.ts`) and saves a zip. `release.yml` packs the parts
   (`scripts/pack-player.mjs`) and tries one on each system; `netlify/edge-functions/player.ts` hands them on, as GitHub lets
   no page read them. What a node needs is in `native/export/`, for both exporters. The parts end in `.part`: Macs update from
   a release's zips by name. **It's live**, with 1.21.1
   the first release that has the parts. *Tried on latch.design in Chrome:* Merry Main Street for a Mac, which opened and ran.
   Nobody has opened a Windows or Linux one, or tried Safari or Firefox. For about two minutes after
   1.21.1 was published, `/player/latest` answered 404 on and off, probably because GitHub's `latest` link still led to
   1.21.0 in places. Expect the same after each release, and wait before calling it broken.
4. The rarer materials and lights in the native 3D (`plans/RUST_CORE_EVERYWHERE_2026-12-25.md`, "Remaining native work").

**What works.** All 411 nodes run on the Rust core, in the browser and on the desktop, with the TypeScript executors kept
as a package that drops in (`packages/engine-ts`). The native player (`latch play`, Play natively, kiosk mode, Export App)
builds for macOS (both chips), Windows and Linux. All 111 examples play in the packaged Mac app.

**Measured 2026-12-28:**
- *Speed* (`npm run bench`, ms a frame, TypeScript and Rust): 21 nodes 0.16 and 0.05; 201 nodes 1.4 and 0.13; 2,001 nodes
  13.6 and 1.35. With one node in four on the page's side, about 1.7 times faster at any size.
- *A first visit* downloads about 4.5 MB, 3.1 of it the core (about 2.8 before). Netlify takes 4 to 5 minutes to build it.
- *The docs:* 39 pages, no broken link or anchor. They were read against the app before the merge, and ten or so claims
  were wrong. Links are tested; button names and the examples in `nodes/contributing.md` aren't.
- *The phone remote* works over the real relay with a second tab as the phone, on the merge's preview.

**Nobody has tried:**
- Syphon and Spout with another maker's app. Between two LATCH programs both work (Spout on CI's Windows machine). Which way
  up others show a picture is from the source (Syphon keeps the bottom row first, as OpenGL does); each node has Flip;
- on real hardware: the three tests above; cameras, location and speech on Windows and Linux; a Raspberry Pi's own
  camera; an exported app on another computer; kiosk mode in the packaged app;
- with real files: a VRoid avatar, a Mixamo or Blender character, a Draco file from Blender, a `.usdc`, a real splat scan;
- the browser's own folder dialog for a linked node, Export App's save dialog, and Character Chat, Remember and Agent
  with real models on the core;
- ZONOS3 Mini natively on Linux. It has no native build for Windows or Intel Macs.

**Waiting for others:** any review of https://github.com/monteslu/three.c/pull/4. LATCH already runs that code, from his
fork.

**Checks.** `cargo test` replays what the TypeScript records; CI's Browser Core runs the flows on the core in a page.
- A macOS arm64 job cancelled with 0 steps had no machine: run it again. That night none was free for hours, so CI's
  Apple Silicon packaging build and the player's never ran on the merged code.
- A PR that conflicts with `main` gets no CI at all, silently.
- The workflows that build the native libraries (`player`, `ffmpeg`, `cores`, `libmediapipe`, `zonos`) start on a push to
  `rust-rework` only. From `main`, run them by hand from Actions; a release calls `player` itself.
- The libraries come from the `runtimes-2` release (`native/fetch-runtime.sh`). Never change a published one: make the next.

---

## 2026-12-28 (night): Syphon and Spout, runtimes-2, and live

- **Syphon and Spout** (`native/crates/latch-host-share`, no framework of theirs needed; the nodes Syphon / Spout Out and In;
  the desktop editor goes through `latch share`, `src/main/share.ts`). The same pixels between two native players, and
  between one and the editor on both engines, 60 fps at 1280 × 720. Traps: a surface other programs can look up needs
  `kIOSurfaceIsGlobal` as a boolean, not 1; read one only after its NewFrame message, or pictures tear; a Mac announces
  servers on the main thread only; and `None` from wasm-bindgen is `undefined` in the page, so Stop didn't let a picture go.
- **`runtimes-2` is out**: all of `runtimes-1`, ZONOS3 Mini's server (Apple Silicon, Linux) and FFmpeg for Intel Macs.
- **The docs, corrected:** the Function page called its code sandboxed (it's restricted, no more); the node guide's examples
  didn't compile (`pure` went in 1.15); the agent page and the Control Panel's list of tiles were behind the app.

---

## 2026-12-28: the packaged Mac app, no reports to Google, linked folders (branch `rust-rework`)

- **Every example plays at 60 fps in a page** (all 111 measured, his M1, a production build). Merry Main Street ran at 18, Inventory
  of a Room at 32 and Cookie Clash at 43. Five things:
  - *The wires' moving dashes.* 125 of them, each repainted every frame: 20 fps with them, 37 to 44 without, at 10% zoom.
    At 50% they cost 2 fps. They hold still below `FAR_ZOOM` (0.4, `useCanvasViews.ts`), where a dash is under 3 px. This was
    the biggest part, and the profiler couldn't show it: it's paint, not script. Hiding parts of the page with CSS did.
  - *MediaPipe's looks*, 11 to 20 ms each waiting for the GPU. `services/ai/mediapipe/` has the tasks (`tasks.ts`, no DOM),
    their worker, and the page's end of it (`besideThePage.ts`): a look sends the newest frame as an `ImageBitmap` and
    gives back what the last one saw. Landmarks match the page's own to the last digit. Segmentation stays on the page (a
    mask has to fit its picture), and so does everything where a worker has no WebGL (Safari before 17) or fails.
    With several people, the service keeps its own pace, so Pose asks every frame (`Net::mp_paces_itself`).
  - *Overlays over a rendered picture* (found measuring the other examples): `drawableOf` read the render back and copied it
    five times, 6.4 ms at 1280 × 720. `ThreeShaderRenderer.drawable` copies it on the GPU: 0.07 ms, the same pixels.
  - *Previews of 2D canvases beside an output*: `renderToCanvas` shrank the shader renderer's canvas to the preview's size
    and `blitToCanvas` grew it back, so its drawing buffer was made anew twice a frame, 12 ms. One canvas that only grows
    serves both now (`drawThroughCanvas`).
  - *Comparing the objects lent to code* (`host/three/read.ts`): 12 ms to 3.5 ms for 400 meshes.
  - Two traps on the way: Vite builds workers without the page's plugins, so MediaPipe's reports to Google would have come
    back (`noUsageReports` is in `worker.plugins` of both configs, and a test holds it there); and MediaPipe hands each
    task its runtime through one global, so two loading at once could fail (`MediaPipeTasks` makes them in turn).
- **The page's core is 8.8 MB, from 10.9** (brotli: 2.84 MB, from 3.59), and as fast. It's built with link-time optimisation
  (`latch-wasm/release.toml`; 1 min 40 on his Mac), and the CMU dictionary is out of it: `Net::pronunciations` asks the page,
  which imports `bellows-voice/dict` the first time a Bellows voice speaks. The native player has it built in as before. What's
  left is code: LATCH's nodes 3.1 MB, Rapier with Parry 1.6 MB. `npm run build:core:quick` is the build for the edit loop.
- **The AI worker starts with the first model used**, not on every visit (283 KB gzipped), and each worker is told whether
  to keep its downloads as it starts: the text generation one never was, so it kept them with the cache turned off.
- **An agent can look at an output on the Rust core.** `latch_capture_output` said "no image yet" of every Main Output there:
  `getNodeTexture` read the TypeScript engine's own map. Every agent tool was then run in Chrome on a playing flow (edits,
  undo, subflows, files, import), and works. Nothing had tried them on the core before. VR's button asks the browser inside
  the click, too.
- **All 111 examples ran again in the page** on the smaller core: nothing threw, no fall back to TypeScript, nothing in the
  console, and the only badges are for what the test takes away (downloads, devices, MIDI). A node's badge is in
  `runtime.nodeMetrics`; `runtime.errors` has only what was thrown. `?engine=` is remembered, so check the status bar for
  which engine a page runs. A speed measured on a build with Vue's development half in it reads half as fast: build with
  `NODE_ENV=production` when a script calls Vite itself.
- **The two engines say the same on every badge** in all 111 examples (`?engine=rust` and `?engine=ts`, one after the other).
- **A frame that fails is no longer the last one.** One stray `drawImage` error in that run (an empty canvas; it never came
  back, so what emptied it isn't known) showed that twelve components, the output windows and the engine's own loop booked
  their next frame after drawing. One throw froze a preview, a projection or the whole flow, which still said it ran.
  They book first now: `useRunningFrames` for components, and `FrameDriver` says a failing frame's error once.
- **CI on the smaller core:** Browser Core and both Native Replays pass. The Windows player's exported app has the icon in it.
- **Selecting with the mouse** (Shift and drag, Command or Control and click) is in Help and the guide now.
- **The packaged Mac app, checked again** with the network blocked: Cookie Clash, Merry Main Street and Inventory of a Room
  at 60 fps, MediaPipe's worker finding the pretend person in every look.
- **An exported app has LATCH's icon on Windows, and its window has one there and on Linux.** `latch-cli/build.rs` writes the
  icon as a Windows resource for MSVC's linker (tried here with LLVM's; CI's player run looks for it in a real export),
  and `icon.rs` gives it to the windows. A Linux file manager still shows a plain program: an icon there needs an installed
  `.desktop` file. Not seen on either system yet.
- **three.js is out of the first load** (1.19 to 0.97 MB gzipped): the texture preview, the agent's tools, the shader
  editor and Render 3D's VR button brought it. `services/visual/textures.ts` tells a texture and draws one without it;
  `xrEntry.ts` lets the button ask for its session inside the click, which a headset insists on.
- **The replays run on every core** (`common::side_by_side`): the flows took 7 minutes of each of CI's two native jobs.
- **A glTF is built beside the frame.** `gltf::make` fills a store of its own on a worker, and `Three::adopt`
  (`latch-core/src/three/adopt.rs`) moves it into the flow's, renumbered. In a release build `robot.glb` (3 MB, 21 clips)
  as an avatar drops no frame; a made-up model of 490,000 vertices (27 MB) takes one of about 40 ms, most likely
  its copy to the GPU (not profiled). The 3D nodes' and avatars' vectors replay as before.
- **A native fetch gave up at 10 MB**: ureq's own limit, which `live.rs`'s `send` never lifted, so a bigger model, avatar
  or answer ended as "Failed to fetch". It's 2 GB now. Found because the timing above came out too good: nothing had loaded.
- **An exported app brings the engine each voice speaks with.** One with Kokoro went without ONNX Runtime, and one with
  Zonos3 mini or Clone Voice without its server: `export.rs` went by a node's type, and Text to Speech's needs go by its
  Engine. Both speak from an exported app since (2026-12-28).
- **The biggest interface files are split**: `TrackListEditor` (`controls/tracks/`), `AgentAccessMenu` (`AgentRelay`,
  `AgentActivity`), `DebugPanel` (a section a file, `useConsoleCapture`) and `NodeView` (`AggregateWidget`,
  `useNodeActions`), each looked at in Chrome afterwards. On the way: the debug console shows an `Error`'s text, where it
  showed `{}`, and the Workstation's tracks fill the node.
- **ZONOS3 Mini speaks, and Clone Voice takes a voice for it** (409 nodes). In the browser it's Zyphra's own WebGPU
  engine, built from a pinned commit into `public/vendor/zonos3/` (`scripts/build-zonos.mjs`) and driven by
  `services/ai/zonos.ts`. Natively it's their server, one 23 MB program (`native/build-zonos.sh`), started by
  `latch-host-voice/src/zonos.rs` with a token only LATCH knows, on a port it picks, and gone when the player is.
  LATCH's changes to it are `native/build-zonos.patch`; both builds forget a recording once its voice is given.
  Measured on his M1: first sound in 0.13 s in Chrome and 0.05 to 0.2 s natively (2.9 s with its start; about 20 s the
  first time ever, while Metal builds its programs). The same clip gives the same voice in both (likeness 1.0000, no
  number off by more than 0.0003); a clone is 0.86 to 0.93 like its own voice and about 0 like another's.
  A cloned voice is a wire value (`{type: 'voice', engine, embedding}`) kept in the flow's Store under its recording. The
  "They Agreed to This" switch is a reminder, not a lock: a flow file can arrive with it on.
  The packaged Mac app speaks with it through Play natively, and in its own window starts on the weights.
  Not tried: Linux (its server is on the processor there, and may be slower than speech), and
  the build script's last step on this Mac (it needs crates.io; `zonos.yml` runs it).
- **What a node asks of its voice is in the vectors** (`voice`, `voiceDrop`; `voiceNow` scripts how it goes), for both engines.
- **three.c is 0.187.94**, with LATCH's changes as they went upstream (monteslu/three.c#4). The old head is the fork's tag
  `latch-0.187.85`.
- **Kokoro speaks natively** (`latch-host-voice`, a `VoiceHost` in `latch-core`). The text is cut and turned into phonemes
  by the app's own code in QuickJS (`reading.js`, a bundle like latch-code's), eSpeak NG being `phonemizer` 1.2.1,
  fetched and checked by its SHA-256. `latch-net/src/live_voice.rs` plays the samples into the master and moves Speaking
  and Spoken by the audio clock. Checked: phonemes and tokens the same as V8's for seven awkward sentences, and Whisper
  hears them back. Opt in: `--allow-kokoro`, `"kokoro": true` in a show, and Allow Kokoro on the node, which an older
  agreement has to be given again for (it was for the browser alone).
- **A q8 model's convolutions along a line are 2 to 3 times as fast**, with the same answer to the bit
  (`latch-host-ai/src/quantised.rs`). ONNX Runtime does integer ones slowly along a line and quickly over a picture, so
  pictures' are left: as floats ResNet took three times as long.
- **Checked the packaged Mac app** (2026-12-28, scratch profile, network blocked, pretend camera and microphone): all
  111 examples play and stop. What failed is what needs the internet, a model nobody loaded, or a device, and each
  node says so. A TypeScript custom node loads from its folder and again when saved; Play natively runs it, and Store's
  value lands in `played/` and goes when the flow is deleted. Slowest there: Merry Main Street at 9 fps, Cookie
  Clash at 13. Not tried: Export App's save dialog, kiosk mode.
- **MediaPipe reported its use to Google every minute**, and has no switch for it. `scripts/noUsageReports.ts` takes
  the address out in both builds and stops a build when a new version has moved it. The font is LATCH's own copy now
  (`@fontsource/jetbrains-mono`, in `base.css`), so neither build names a Google address for it. **Google still hosts MediaPipe's
  models** (`runtimePins.ts`), which a browser downloads the first time a node needs one; the desktop app carries them.
- **A custom node's folder can be linked in the browser** (Chrome and Edge: `showDirectoryPicker`). `linkedFolders.ts`
  looks at each linked node's files once a second (dates and sizes), and the loader reads a changed one as it does the
  desktop's folder. What last loaded is kept in the browser with the folder's handle, so the node works while the
  folder can't be read, and a mistake changes nothing. The review says that later changes run without asking. A node
  can't change its id this way. After a reload the browser may want to be asked again: a notice has the button, since
  only a click may ask. Tried in Chrome with a folder of the page's own file system; **the browser's own folder dialog and
  its permission prompt have only been tried with a made-up folder** (`tests/helpers/fakeFolder.ts`).
- **`ControlRenderer` only picks the widget now**: slider, switch, number and colour are a file each, and a number
  field's sideways drag is `useScrub`. Every style rule is as it was.
- **YOLO names the model it couldn't get.** The browser's own error is only "Failed to fetch".

## 2026-12-28 (before that): splats, blending, material maps, and no stop for a new material (branch `rust-rework`)

- **Splats' view-dependent colours are drawn natively** (spherical harmonics, every degree). `latch-net`'s readers keep
  the bands packed as Spark packs them; `gpu3d/splats.rs` (everything about drawing splats, out of `quads.rs`) adds them
  to each splat's colour before it's drawn, rounded where Spark rounds. Nothing is written again while the splats, the
  camera and the node's settings are the same, and a big scan is written on several threads.
- **The native player blends as the app does.** three.c mixed linear light and encoded it in a last pass, as three's node
  renderer does; the app's WebGL renderer mixes encoded colours, so glows, glass, points and splats came out brighter
  natively, and multisampled edges differed. The fork has `t3_renderer_set_encoded_blending`: each program tone maps and
  encodes its own colour into the output texture, and what glass lets through is drawn first, as light. LATCH turns it
  on (`gpu3d/mod.rs`). Post effects still draw linear light into a target, as the app's do.
- **Checked against Chrome:** 43 cases, five of them new or redrawn (`shinySplats`, `agx`, `neutral`, `glassClear`,
  `splats`). The galaxy went from 253‰ of its pixels past 8 levels to none, `points` from 72‰ to 4‰, `clear` from 92‰
  to 1‰. What's left is outlines and lines, where two GPUs' multisampling differ. The limits in `pixels3d.rs` are
  tightened to match.
- **The physical materials' maps are drawn** (clear coat, sheen, soap film, brushed metal, glass, thickness, highlight,
  clay), with dispersion and Phong's specular map. three.c had no fields for them; its feature word was full, so
  programs have a second one. Cases `finishMaps` (a ball a map, a third on the second UVs) and `specularMap`: outlines
  alone differ.
- **A PointsMaterial's vertex colours are drawn**, three numbers a point or four (case `colourPoints`): a copy's
  attribute `pointColor`, white and left alone for a cloud without them.
- **A new material doesn't stop the picture any more** (it was 0.48 s for a toon avatar, 1.1 s the first time a computer
  met it). three.c asks a host for a program its tables lack (`t3_renderer_set_program_source`) and makes pipelines
  asynchronously (`t3_renderer_set_async_pipelines`), both in the fork. `latch-three/src/programs.rs` is the policy: read
  it from `<cache>/programs/<this build>/`, or build it on another thread (`latch-workers`, three at most). Meanwhile
  Render 3D shows its last whole picture (`gpu.rs`, `three_render`); with none yet, what there is. A run that isn't in
  real time waits instead, so its frames are the same every time, and so do the tests.
  Measured in a release build at 60 fps, the graphics driver's cache cold: the slowest frame was 787 ms with the
  programs already kept, and is 18 ms now (the first frame, which opens the GPU, takes 82).
- **Shader's vertex code runs natively** (it was an error). `latch-gfx/src/glsl/vertex.rs` gives it what three does (the
  quad's attributes, the matrices as constants, a varying met by name), and the program is `gpu/program.rs`, out of
  `gpu.rs`: compile, bind and draw for every shader. Back faces are left out, as the app's are. A fragment shader also has
  the rest of three's prefix now (`cameraPosition`, `texture2DLodEXT` and the like), and `gl_FrontFacing` is true in it,
  as in the app. Four new cases in `tests/pixels/chrome.ts` match Chrome to the byte, and the other 87 pictures
  are as they were. Not there: `#include <…>` of three's own shader chunks, and a matrix as a varying.
- **Location on Windows and Linux** (`latch-net/src/live_geo/system/`; the watches stay in `live_geo.rs`). Windows is called
  as Chromium calls it: off in Settings is a refusal, no location service is "unavailable". Linux is GeoClue over D-Bus,
  as the desktop file `latch`; with no desktop agent it refuses, unless `/etc/geoclue/geoclue.conf` allows `[latch]`,
  and the player says so. Neither adds a crate to the lock file. The player's build now asks a stand-in for GeoClue
  (`latch-net/tests/fake_geoclue.py`), allowed and refused, and a Windows runner's own.
- **Text to Speech speaks natively on Windows and Linux** (`latch-net/src/live_speech/system/`, laid out as location's
  is; the utterances stay in `live_speech.rs`). Both are asked as Chromium asks them, so a rate or a pitch means the
  same. Windows is SAPI (`windows.rs`), which says each word as it's reached, so Spoken follows it; `said.rs` finds a
  word's place in the text when the pitch has made it XML. Linux is Speech Dispatcher over its socket (`ssip.rs` is the
  protocol, `linux.rs` the talk), started if it isn't running; it says only when a text ends. No new crate and no
  library to link. The Linux half is tested on any Unix against a server made up in `linux/tests.rs`. The player's
  build has a real Speech Dispatcher say a line (it did, on `de048b46`), and asks a Windows runner's voice, which loads but
  can't speak there (`0x8004503A`, most likely for want of a sound card). **Nobody has heard either yet.**
- **A motion file is measured beside the frame** (`Measure` in `avatar/motion_files/mod.rs`, by `Net::aside`).
  `robot.glb`'s 21 clips stopped the picture for 0.2 to 0.4 s in a release build, and 0.03 s now.
- **So is any model's file read, and its pictures decoded.** The live host decoded every picture on the frame, though
  `Net::bitmap_decode` lets it answer later, and the glTF's JSON was parsed there, twice for Avatar and Motion. The
  slowest frame while `dog.glb` loads went from 289 ms to 76, `moheeb.glb` from 141 to 58 (as an avatar 136 to 57). (Building the scene followed: see the top.) Work asked for this way is an
  `Aside` (`latch-net/src/aside.rs`); the live host's threads are `latch-workers`, which was `latch-three`'s own. A replay
  does it at once, so its frames are as recorded.
- **Looked at the app and the docs site at a phone's width** (390 px, in a frame of a page of my own). Fixed: the status
  bar's phone rule never applied (a later rule weighed the same), the starter's ends were out of reach, the AI models'
  switches were crushed, and an empty Control Panel's message sat under its empty grid. At any width: Agent Access had
  no colour of its own since the header was split, near-black on near-black (a parent's scoped style doesn't reach into
  a child component). The docs site, Settings, Custom nodes, Connections, Bluetooth and the Node Explorer were fine.
- **Models packed with Draco**, in both engines (both refused them). In the app it's three's `DRACOLoader`
  (`services/visual/draco.ts`), fetched with Google's decoder the first time a file has such a mesh; a build plugin
  (`scripts/dracoFiles.ts`) keeps out the 1 MB of decoders nothing asks for. Natively the crate `latch-draco` runs that
  same decoder in `wasmi`, custom nodes' interpreter, so a mesh is the same to the bit, and
  `tests/unit/native/draco.test.ts` holds its copy to three's. Half a million triangles take 0.31 s in a release build
  (0.05 to 0.08 s in V8), so a load does it off the frame: `Net::aside`, new, is any host's way to do work too long for
  one, and a replay's does it on the spot. Nothing here writes Draco, so `tests/helpers/dracoGltf.ts` writes its plainest
  form by hand. **Not tried: a file from Blender or glTF Transform**, whose meshes use the format's other form (edgebreaker).
- **A glTF's instanced meshes are read natively** (`EXT_mesh_gpu_instancing`, `model/gltf/instances.rs`): the drawing,
  picking and describing were there for Instances 3D. As three does it, down to its odd parts: a material is cloned for
  its geometry a second time (which turns its normal scale back over), and copies of a mesh with morph targets have no
  weights. Colours come in bytes or with an alpha, so what's drawn is kept beside what's described
  (`three::INSTANCE_COLORS`). A shared mesh of several parts was also named `undefined_instance_1` natively. **In the
  app**, copies of a mesh with morph targets stopped Render 3D (three's `WebGLMorphtargets` reads weights they don't
  have), so both engines give them some, all 0 (`withWeights`). three.c drew no such copies and cast them no shadow:
  both added to the fork (`ebe8b09`), and the pixel case `copies` holds them to Chrome with the weights up.
- **A draw three.js throws at is Render 3D's error, not the end of the core** (found with the model above, in the
  browser). A host call that throws goes through the core's own frames and leaves it unusable, so `HybridEngine` drops
  it and the run goes on in TypeScript, every node's state lost. `Net::fault` was there for this, for sound; drawing
  goes through it too now (3D, shaders, 2D canvases, pictures up and down, Live2D's frame), by `Faults` in
  `page_net/js.rs`. **An import there that can throw at what a person made has to be a `catch` one, its answer given
  to `Faults`.**
- **The flow recorder could save errors as answers.** A flow past its 120 seconds goes on, and the next one took that
  flow's `Math.random` for the real one: endless recursion, caught by the Function node and recorded. The next flow now
  waits for it to end. The one that ran out was Merry Main Street: Draco's `prepare` ran after the flow's fake blob URLs
  were in, so its worker never started (`prepareNodes` runs first now). CI would have failed on it.
- **A glTF's soap-film thickness was lost natively** (`iridescenceThicknessMinimum` and `Maximum`), and an earlier note
  here said wrongly that the app loses it too. CI's replay of `8ea82856` fails on it. The suite here passed because it
  replayed recordings older than a change to `threeDescribe.ts`: **after changing a describing helper, record again.**
- **Not checked:** a real training run's scan, how fast a scan of a million splats draws, and location on a real Windows
  or Linux desktop.

## 2026-12-28 (earlier): cameras and microphones (branch `rust-rework`)

- **Audio Input had three faults in both engines** (`main` still has them): Source was never read, nothing closed the
  microphone (it stayed open after Stop), and Beat was declared and never sent. **Webcam** ignored Device in the same way
  once any camera was on: two nodes with different Devices showed one camera, and a change did nothing until Stop.
- **Nodes share cameras and microphones one a device, in one place an engine:** `engine-ts/src/shared/devices.ts` and
  `latch-core/src/devices.rs`. The last node to let go (Stop, delete, switched off, another device) closes it, and a
  refusal is asked for again after 3 s. The app's own are `OpenDevices` (`services/openDevices.ts`): `cameras` and
  `microphones`. `WebcamCapture` is gone, and `AudioManager` has no microphone or device lists any more. A closed
  microphone's node stays there, silent, because the nodes after it still have to disconnect from it.
- **Device pickers** (`useDeviceEnumeration.ts`) read the list again when a device is allowed or plugged in, and show a
  picked one that isn't there as "(not found)" instead of a blank.
- **Beat is Beat Detect's own** (`engine-ts/src/shared/audio/beats.ts`; `Beat::find` in `audio/analyzer.rs`) at its
  default settings, so the two agree.
- **`Net`'s microphone calls take a device:** `mic_open`, `mic_opened` (its node), `mic_close`.
- **Webcams play natively on Linux and Windows.** `CameraHost` (`latch-core/src/host.rs`) films, `live_camera` decides
  which camera an ask means. On a Mac it's AVFoundation; elsewhere FFmpeg, from `latch-host-media/src/camera/`. The
  player's build checks that its FFmpeg has the system's camera input, and tries one on Linux. Those two systems open a
  camera only once, so asks for the same one share its pictures, at the size it was first asked for.
- **A flow names its cameras and microphones when it leaves the browser** (`services/deviceNames.ts`), since a browser's
  device id means nothing anywhere else. The player looks for the name, says once if it isn't there, and uses the
  system's own.
- **Opening either no longer stops the picture.** macOS held the frame for 60 seconds on this Mac while it decided about
  the microphone. Each opens on a thread of its own.
- **Checked:** the nodes, `native/flows/shared-devices.latch` and the 16 examples with a microphone replay exactly; two
  pretend cameras and microphones in Chrome on both engines (picked, changed while playing, refused, all closed at Stop).
  **Not checked:** a real microphone or camera natively since the change (macOS hasn't given this terminal either), and
  a real camera on Linux or Windows.

## 2026-12-28 (earlier still): Render 3D's depth and ambient occlusion (branch `rust-rework`)

- **Include Depth blanked both of Render 3D's outputs in the app**, on either engine: it handed out raw textures of the
  3D renderer's WebGL context, which no other renderer in LATCH can read (`main` still has this). The picture is now the
  same with it on or off. Depth is a picture of its own (`services/visual/depthPicture.ts`): white at the camera,
  black at the new **Depth Range** (10), nearer is brighter as in Depth Estimation. It costs a second draw of the scene.
  `ThreeRenderer`'s render targets had no other user and are gone.
- **The native player draws both.** `ThreeDraw.depth` asks for the picture; `gpu3d/passes.rs` has the draws that go into
  textures of our own. `ao3d.rs` is three's `GTAOPass`; its normals come from drawing the visible meshes with a normal
  material in place of theirs (three.c has no `overrideMaterial`).
- **Checked against Chrome:** depth has no pixel more than a level off (`depth`, `depthFlat`). Occlusion is as far from
  Chrome as Chrome is from itself, since its denoise's noise is random each time (`occlusion`, `occlusionFlat`).
- **Depth of Field was wrong through an orthographic camera in the app** (three's `BokehPass` always reads depth as a
  perspective camera's). Fixed in `postfx.ts`; `main` has it too.
- **The recorder gave a resized 3D picture its first size** (`tests/helpers/fakeGfx.ts`), so a node after it would have
  been recorded at the wrong one. `native/flows/render-depth.latch` changes the size partway.
- **As in the app:** occlusion shows through a double-sided sheet seen from behind, and a Heightfield occludes as if it
  were flat, because the normals are drawn with a plain material.

## 2026-12-27: every motion file plays natively (branch `rust-rework`)

- **Motion reads VMD, VRMA, FBX, glTF, GLB and VRM files in the native player**, as well as BVH, and an avatar's own
  clips. The code is `latch-net/src/avatar/motion_files/`: `mod.rs` tells the formats apart and measures a motion on
  the humanoid, `sample.rs` plays a clip on the file's own skeleton 30 times a second (`@hackbuild/retarget`'s
  three.js half). A model's file is read by the loads 3D Model and Avatar use (`Models::open`), and built in a store
  of its own that is dropped afterwards.
- **Checked against the app:** `tests/unit/vectors/motions.test.ts` records 16 files (`tests/helpers/motionFiles.ts` makes
  a VMD and a VRMA) and `latch-nodes/tests/motions.rs` replays them; `native/flows/motion-clips.latch` plays
  `robot.glb`'s clips on Boxy. Clips that three samples may be 1e-15 off: V8's `Math.sin` isn't `libm`'s in the last digit.
- **Open:** the clips are sampled on the frame, as in the app, so a file with many stops the picture for a moment
  (0.2 to 0.4 s when `robot.glb`'s 21 clips load, release build; beside the frame natively since 2026-12-28). No VMD, VRMA or Mixamo FBX made by another program has been tried.

- **Light maps and toon gradient maps are drawn** (`MAP_SLOTS` in `gpu3d/mod.rs`; case `bakedAndToon`). A gradient map
  must use `NearestFilter`, which three.c's program assumes; one that smooths is left out, and the player says so.

- **The Windows player was built without ONNX Runtime and FFmpeg, and CI said success.** GitHub's Windows machines have
  no `unzip` any more, and `stage-player.sh` took the failure for "no build for this system". `fetch-runtime.sh` now
  unpacks with Windows' own `tar`, and ends with 3 only when there's no build; anything else stops the player's build.

## 2026-12-27 (later again): characters that aren't VRMs play natively (branch `rust-rework`)

- **An Avatar can be a GLB, glTF or FBX in the native player**, and a VRM can keep its files beside it. Bones are found
  by name (Mixamo, Unreal and the rest, by his `hackbuild-rig` crate), arms resting in an A pose are lifted, centimetres
  become metres, faces come from the morph targets' names (ARKit's and Oculus's too), and an FBX's Phong and Lambert
  materials become standard ones.
- **Avatar and 3D Model read files the same way.** `latch-net/src/model/files.rs` has both: `Models::open` gives a
  `Held`, and letting go of that lets go of the load and its pictures.
- **Where the rest is:** `latch-net/src/avatar/load/`: `normalize.rs` (bones, floor, which way it faces), `units.rs`,
  `faces.rs`, `repair.rs`, `hidden.rs` (meshes an FBX switches off), `to_vrm.rs` (the skeleton in the body's frame,
  which a VRM 0.x gets too; it was `body_aligned.rs`).
- **Fixed in the app too:** the Avatar's `expressions` output was empty for a GLB or FBX, so Speech Actions had no moods
  to offer. `main` still has this.
- **Checked:** recorded from the app and replayed (`tests/helpers/plainBoxy.ts`, `fbxBoxy.ts`), and `robot.glb`, a GLB
  and an FBX looked at in the player beside Chrome. No character exported by Mixamo or Blender itself has been tried.
- **A flow's recording can be spoiled by the one before it.** `gallery-live2d-talks` failed its replay because the flow
  recorded before it had timed out. If one flow differs, record it alone (`-t "gallery-live2d-talks$"`) before looking for a bug.

## 2026-12-27 (later still): OBJ, FBX and USD models play natively (branch `rust-rework`)

- **three's own loaders read them**, in QuickJS on a thread, one runtime a file: `latch-code/src/model_files.rs`, its
  JavaScript in `model_files.entry.js` and `model_files.page.js` (`npm run native:bundles` after changing either).
  They hand the store a description, as `threeDescribe.ts` writes one. The host trait is `ModelReader`
  (`latch-core/src/model_file.rs`); what comes of its answer is `latch-net/src/model/parsed.rs`.
- **Pictures arrive as the page's do**, through `<img>` loads (`Net::image_load`): an FBX shows at once and its
  textures follow; a USD waits for its own.
- **A USD stage's clips play on its joints, not on a prim of the same name before them.** This one was wrong in the
  browser's Rust engine too (`three/animation.rs`, `host/three/read.ts`).
- **Comparing with Chrome found older gaps in the native 3D**, fixed here: a script's canvas as a scene's background was
  upside down; bump maps weren't drawn; a mesh without normals wasn't drawn; a see-through double-sided material was
  unlit from behind, and drew its faces in any order (three.c fork, `da928c7`).
- **`latch-three/build.rs` didn't watch three.c's `tools`**, so a change to its builder was only picked up by a clean
  build. It does now.
- **Record vectors with Node 24.** Node 22's `Math.pow` differs in the last digit, and a replay then fails by one.
- **Open:** a USD's rectangular lights aren't drawn (three.c has none); lines and points that share a mesh's material are
  drawn unlit; no binary USD (`.usdc`) has been tried, only text stages and a USDZ of one.

## 2026-12-27 (later): more glTF files play natively (branch `rust-rework`)

- **The material extensions and lights load and draw** (`latch-net/src/model/gltf/physical.rs`, `lights.rs`): clear
  coat, sheen, transmission and volume, IOR, specular, iridescence, anisotropy, emissive strength, rough diffuse,
  bump. One of these used to make the native player refuse the whole file. WebP textures load too.
- **A glTF light aims at a child of its own.** The store keeps that object under `three::AIM`, which a description
  never shows; `gpu3d/scene.rs` (`aim`) gives three.c the object itself.
- **`threeDescribe.ts` writes every physical field and map now**, so all nodes' recordings with a
  `MeshPhysicalMaterial` changed: an old `native/vectors/` fails until it's recorded again.
- **The libraries CI builds have a permanent home**, the `runtimes-1` release (he approved it): MediaPipe, FFmpeg for
  Apple Silicon and the emulator's cores. `fetch-runtime.sh` takes them from there with `curl`, each archive pinned
  by one hash, and no longer needs `gh`. `publish-runtimes.sh` makes the next one. It's a prerelease and its tag
  isn't a version, so the app's updates, "latest" and the release notes pass over it (each checked). The comments
  in `ffmpeg.yml`, `cores.yml`, `libmediapipe.yml` and the build scripts still say "artifact": editing one of those
  files starts its build, which takes hours, so they wait for a real change.
- **The samples (25 MB) and `opencv.js` (10 MB) stay in the repo.** His decision.
- **Models packed with meshopt** open in the app and natively (`model/gltf/meshopt.rs`, `visual/gltf.ts`).
- **`gpu3d/` is a file a concern:** `materials`, `geometry`, `textures`, `scene`, `points`, `quads`, `mtoon`, `values`.
- **Open:** the extensions' own maps aren't drawn (three.c has no fields for them; the player says so once),
  nor is dispersion. `EXT_mesh_gpu_instancing` and AVIF textures are still refused (the first until 2026-12-28).

## 2026-12-27 (last): avatars people make play natively (branch `rust-rework`)

- **VRM 1.0 and 0.x files load and draw in the native player**: MToon with its outlines, faces that recolour or
  slide a picture, look-at, spring colliders and limits, node constraints. Recorded from three-vrm and replayed
  (`tests/helpers/richBoxy.ts`, `toonBoxy.ts`, `oldBoxy.ts`); the drawing is compared with Chrome in
  `latch-gfx/tests/pixels3d.rs` (`toon`, `toon-outlines`, `wraps`). A 0.x was also compared with the page by eye.
- **Where it is:** `latch-net/src/avatar/load/` (a file a concern; a 0.x's parts in `vrm0.rs`, its second skeleton in
  `body_aligned.rs`), `model/gltf/mtoon.rs` and `vrm0_materials.rs`, `latch-three/extensions/mtoon.mjs`,
  `latch-gfx/src/gpu3d/mtoon.rs`. A 0.x's materials become 1.0's before the parser reads them.
- **Bugs found on the way, fixed here:** spotlights aimed at the origin whatever their Target (native only); maps that
  mirror, or repeat on one axis only, weren't drawn (three.c fork, `6a87367`); a flow file whose wires have no
  ids froze the canvas (on `main` too, since #66).
- **A new kind of material stops the picture less:** three.c's builder parsed three.js again for every program, and
  keeps its bytecode now (fork). When a toon avatar first appears that's 0.48 s, from 0.91 (release build).
- **Open:** (those 0.48 s are off the frame since 2026-12-28.) The test avatars are
  Boxy with the parts added; no VRoid file of a real person's has been played natively yet.

## 2026-12-27 (night): every example plays natively (branch `rust-rework`)

- **All 110 examples run in the native player**, with a made-up video as the camera. What failed is fixed: the
  OpenCV nodes had no host (`latch-net/src/cv.rs`, `live_cv.rs`), skinned meshes with morph targets cast no shadow
  (three.c fork, `bfde443`), and a canvas drawn by code couldn't be a scene's background.
- **Code gets three's own classes** for the 3D objects on its wires, natively too (`latch-code/src/three.js`; the
  bundle is made by `npm run native:bundles`). A new generated bundle also goes on ESLint's ignore list.
- **A script's second is processor time**, less what the host spends on its canvases (`latch-code/src/limit.rs`).
  By the wall clock, a heavy first frame was stopped.
- **`lighter` and most other canvas operators drew the whole canvas for every shape.** Merry Main Street fell to
  3 frames a second; it holds 60 now. `sample latch` shows where a frame's time goes.
- **`latch-gfx`'s GPU tests don't run in CI** (no GPU), so CI lints them. Run them here with `--features gpu`.
- **Not checked:** the page's core hasn't been rebuilt here since these changes (`npm run build:core`). Live2D's
  sample model loaded only in part: GitHub's raw host was answering 503.

## 2026-12-27 (late): custom nodes in the browser, search, the header, and node faces (branch `rust-rework`)

**Use these for anything new.**

| For | Use |
|---|---|
| asking the editor for something from another view | an ask in `stores/ui.ts` that calls `ui.showEditor()` |
| finding things by what was typed | `utils/search.ts`: every word has to be there, in any order |
| a node's ports, on a face of its own | `nodes/NodePorts.vue` |
| a node's name in its header | `nodes/NodeTitle.vue` with `nodeTitle` (`nodes/nodeFace.ts`) |
| play, pause and stop buttons | `useExecutionControls` |
| a file's size | `utils/formatBytes.ts` (there were five, which didn't agree on a MB) |
| a secret in a connection's settings | `services/connections/secretPlaces.ts` |
| Monaco | `services/monaco/editor.ts`, only through `MonacoEditor.vue`, or lazily |

- **Custom nodes in the browser app**: Custom nodes… under the node palette. It shows the code and what the
  node says it uses, and none of it runs before it's accepted. They're kept in IndexedDB. TypeScript works
  (the compiler, 3.5 MB, is fetched only for a `.ts`), and so does a Rust node built to wasm. A missing or removed
  one leaves a placeholder that keeps its wires, and comes back when it's added again.
- **From the Control Panel**, adding a node, inserting an example, Flows and All mappings did nothing. They
  bring the editor to the front now.
- **Search** took any letters in order: "lfo" found 137 nodes, and "web socket" none.
- **The header, the runtime status and the node explorer are split.** Shortcuts no longer act behind a
  dialog (Backspace deleted the node under it), and Cmd+S saves.
- **Node faces**: Function wrote its port names over its code, and a renamed Knob still said Knob. All faces
  use the shared ports and title now.
- **Graph is at data version 2.** It drew three points when none were set but plotted only the first. A
  version needs three things: `migrate` in `node.ts`, the same in Rust, and cases in
  `tests/unit/docs/nativeDefs.test.ts` (`npm run docs:native`). Then `npm run docs:llm`, and
  `npm run build:core` for the page's core. Without the Rust one, the core refuses old flows with that node.
- **Monaco** came with eighty languages and four checkers whose workers never started. The web build's
  scripts went from 61 MB to 51.
- **An HTTP connection has its own headers** (a field in its settings). They're hidden once saved, unless the
  name says they're harmless (Accept, Content-Type). A template's Test uses `ConnectionManager.trial`.
- **The desktop app encrypts connections' secrets where flows are stored** (`services/connections/sealedSecrets.ts`,
  `src/main/secrets.ts`), old ones at the next start. Only `flowStorage` seals and opens. One that can't be
  opened is blank and isn't lost by a save. An older LATCH can't read them. A browser still stores them plain.
- **A question from code that isn't a component**: `ask()` in `services/ask.ts`. ESLint refuses
  `confirm`, `alert` and `prompt`.
- **Where a connection's secrets are is one list now**, `services/connections/secretPlaces.ts`, request templates'
  headers, addresses, bodies and parameter defaults included. Hiding, the export question and sealing all go by it.
- **A saved connection that wasn't set to connect at start never worked** from a node in the page: it has an
  adapter only once something connects it, and the node that should couldn't find it. That's HTTP's default.
  `ConnectionManager.getAdapter` makes it now, as the native player did. An HTTP request doesn't wait for
  "connected", and HTTP Request keeps its error until the next request. On `main` too (#65).
- **The native player keeps things between runs** (`latch-host-data`): Store's values, which it used to lose at
  Stop though the node promises to keep them, and Character Chat's Remember, which it didn't have. `--data`, a
  show's `data`, or a folder for the flow (`latch-shows/<flow id>`); the desktop app's is `played/` in its own
  folder, and a flow's part goes when the flow is deleted. Conversations recorded from the app's own memory
  (`characterMemory.vectors.ts`) come back the same, 62 of 62. It recalls by meaning only once something else in
  the flow has loaded Text Embed's model.
- **Remember brought back two notes at most**, not three: the library takes two from a section, and LATCH's have
  none. `main` still has this.
- **Not checked:** the custom nodes dialog on the desktop, at phone width, and with a real folder dropped on
  it; the model prompt and loading pill live.

## 2026-12-27 (evening): one dialog, one menu, and edits that aren't lost (branch `rust-rework`)

**Use these for anything new.** Every dialog and menu in the app is on them now.

| For | Use |
|---|---|
| a dialog | `modals/DialogFrame.vue` (buttons in `actions`, more in the title bar in `tools`, `layer` 1 for a question over another dialog) |
| deleting something | `modals/ConfirmDialog.vue`, with `usesText(nodeUses(nodes, id))` when nodes can use it |
| leaving edits behind | `modals/UnsavedDialog.vue`, inside the dialog that asks |
| asking for a name | `modals/NameDialog.vue` |
| a menu | `menus/PopupMenu.vue` and `menus/menu.ts` |
| writing code | `editors/CodeDialog.vue`, with `useNodeCode` for the draft |
| selecting nodes | `ui.selectNodes(ids)`, the only way |
| adding a node from outside the canvas | `ui.requestNodeAdd`, `ui.requestNodeGroupAdd` |

- **Shader and Function editors:** closing with changes asks. The shader editor threw them away on Escape;
  the function one's Cancel did. Cmd+S saves and stays. A shader error names the author's own line. The
  preview uses the node's vertex code and what its controls hold.
- **A Shader's `vec2` and `vec3` uniforms have number fields.** They had no control at all. The color picker
  of a `vec4` did nothing, in both engines; it does now, and 4 new recorded frames hold them to it.
- **A connection is tested as it's typed**, by `ConnectionManager.test`, on an adapter of its own. It used to
  test the saved settings and hide the reason. For HTTP it said Connected for any address. An adapter can
  have a `check()` for what connecting doesn't show (HTTP and AI Endpoint do).
- **A saved password's field is empty and says it's saved.** It held the placeholder, so typing at its end
  saved the placeholder with it.
- **HTTP request templates:** a parameter's own value and Required did nothing, in the app and natively.
  Cancel, and a test, changed the saved template.
- **Flow tabs:** renaming one that wasn't open in front was lost on reload.
- **Split:** the Bluetooth manager, the template, connection, shader and function editors, and the flow tabs.
  Tests for each were written first or beside it.
- `main` still has the bugs above. They are fixed on this branch only, with no pull request.
- **Missing, noticed on the way:** an HTTP connection's own headers (a key for every request) can't be set in
  the app, though the adapter sends them. They'd have to be hidden like a password (`redactSecrets.ts`).
- **Not checked:** dialogs and menus over the desktop app's title bar; pairing a real Bluetooth device since
  the split; a test of a real AI server.

## 2026-12-27 (later still): custom nodes finished, and what nothing used removed (branch `rust-rework`)

- **Custom nodes** (the desktop's `custom-nodes` folder; the guide is `docs/guide/custom-nodes.md`):
  - They load when the app starts, in `App.vue`, before the flows. They used to wait for the editor to open.
  - One that doesn't load says why in the app, and a mistake while editing leaves the last working one. An
    error while it runs shows on the node, in the app and natively. Both were console messages before, or
    nothing.
  - The code is evaluated for each node, so a variable outside the function is that node's own from Play to
    Stop. Natively it always was; in the app all nodes of a type shared it.
  - The validator had its own, old, lists of categories and port types. It asks the store's now, and keeps
    `when`, `feedback`, `alsoIn` and `performance`.
  - The guide's example was run as written in the desktop app, in Play natively and with `latch run`.
- **What nothing used is gone**: 2,750 lines, with two services, a second and older copy of seven logic
  executors that the tests were testing instead of the real ones, and the nineteen empty category
  `index.ts` files. `unreached-files.test.ts` fails when the app can't reach a source file.
- **`EditorView` is split** (856 lines to 339): `EmptyCanvas`, `SnippetGhost` and `CanvasMessage` in
  `components/canvas/`, `useCanvasEvents` for what clicks, drags and selection do. All 1,780 elements
  measured the same before and after, at two widths.
- **A placed example stays selected**, so it can be moved as one, and cancelling with a right-click doesn't
  open the browser's menu. `main` still has both.
- **`docs/nodes/node-types.md`** is a page on port types and controls, checked against the code. The old one
  broke the web build (Markdown read `<id>` at the start of a line as HTML). Before a push, run
  `npx vitepress build docs --outDir <somewhere>` as well as the other gates: nothing else here builds it.
- Merged to `main` and back here: #63 and #64. Nothing is open there but the draft, #33.
- **For later:** the browser app has no way to add a custom node. The approval prompt a stranger's node would
  need was never built (the connection gate behind it denies by default, and nothing makes a `community`
  node yet). Connection passwords are saved as plain text with the flow; Electron's `safeStorage` could
  encrypt them on the desktop.

## 2026-12-27 (night): tiles in their nodes, map mode, and engines that import no store (branch `rust-rework`)

- **An engine is handed the app it runs in** (`engine/app.ts`: the flows, the metrics, the definitions) and
  imports no store. ESLint holds it to that. The app's is `stores/engineApp.ts`, and `services/engine.ts`
  keeps the page's one engine. What a node is has its own file, `engine/nodeDefinition.ts`;
  `@/stores/nodes` still gives the types. In a test: `new ExecutionEngine(engineApp())`.
- **Each Control Panel tile is in its node's folder.** The node's `performance` declares its size, place,
  colour and what it sets; a built-in that draws its own has a `PanelTile.vue` there. Six tables by type
  name are gone, and `panel-tiles.test.ts` fails when a tile sets a control its node doesn't have.
  `NODE_SPEC.md` has a section on it. A phone is sent what a tile `shows` for built-ins alone: a custom
  node could name its key there.
- **Map**, on the panel's bar, maps one control after another to a MIDI controller or keys.
- **On the panel:** a finger drags a number sideways, a mapped tile says what plays it, and a tile's name
  can be typed over with the mouse in Edit Layout (#61).
- **One desktop copy per profile** (#60): a second one showed an empty library.
- **An exported app that can't play says why in a box** (`latch-cli/src/notice.rs`), and has LATCH's icon on
  a Mac. A kiosk's says nothing: a box would hold up whatever restarts it. The box was seen on a Mac only,
  and a Windows or Linux export still has no icon.
- **Webcam and Webcam Snapshot on the core** follow a phone that's turned. They kept the size the camera
  had when it opened.
- **The biggest Vue files are being split**, each with tests written against the old one first:
  - Local AI Models (1,694 lines) is `components/aiModels/`, the Properties panel (1,325) is
    `components/properties/`, a file a section, and `BaseNode` (1,186) is its parts in `components/nodes/`.
  - The Control Panel (1,333) is `components/controlPanel/`: the view is the frame, `TileFrame` one tile,
    `TileWidget` what's in it. `usePanelTiles` says which tiles there are and where.
  - The sidebar (1,120) is its tabs, and the palette is `components/palette/`, with `usePaletteSections`
    and `usePaletteDrag`.
  - `useServiceState(service, read)` is how a component follows a plain service that has `subscribe`.
  - `effectiveControls` is the one place a node's own controls join its definition's.
- **Every node's ports are drawn by `PortHandle` and `NodePorts`** (`components/nodes/`). Twenty faces had
  copies that had drifted: they now show live values, glow during keyboard wiring and name their ports.
  `node-ports.test.ts` checks that each face draws every port. A dark face sets `--port-border`.
- **`component`, `requires` and `connections` beside a definition were read by nobody.** `defineNode` puts
  them on it, so Phone Motion, Location and Screen Capture say when they can't work here, and
  `new-node --component` makes a face that appears.
- **Each flow has its own view of the canvas** (`useCanvasViews`): found as it was left, whole the first
  time, 100% for a new one. All framing goes through it, by stored positions. Don't use Vue Flow's
  `fitView`: it leaves out nodes it never drew.
- Merged to `main` and back here: #59 (the panel's dead store code), #60, #61, #62 (what a node needs).
- **Checked in Chrome:** a flow with all 15 kinds of tile, each worked by hand while it played; both engines
  at 60 fps; map mode with a pretend MIDI device and with a key. The phone's page is 162 KB gzipped.
  Every node type's size and port places were measured before and after `BaseNode` was split (408, open and
  collapsed: no difference) and before and after the faces changed (a few pixels, all onto the edge).
- **Not checked:** map mode with a real controller; a finger on a real touch screen (tiles, and the ports,
  which are 18 px there now); the one-copy lock on Windows and Linux.
- **If Windows ever gets an installer** (releases are a zip): LATCH must handle Squirrel's
  `--squirrel-install`, `-updated`, `-uninstall` and `-obsolete`. Electron says it's Squirrel-aware, so
  Squirrel makes no shortcuts itself and starts extra copies.
- **CI:** a mac-arm64 job cancelled after 15 minutes with no steps never got a runner. Run it again.

## 2026-12-27 (late): the Control Panel from a phone (branch `rust-rework`)

- **Phone Remote**: **Phone** on the panel's bar shows a QR code; a phone that opens it asks to join with a
  four-digit number that shows on both, and once it's allowed it has the panel. Over relay.clasp.to.
  - `services/remote/`: `host.ts` is the computer's end, `phone.ts` the phone's. `keys.ts` gives each phone
    its own encrypted channel (the link's secret, never sent, and a key exchange). `pipe.ts` numbers changes
    and sends them again: the relay lost 43 of 300 messages in one burst. `share.ts` says what a phone sees
    and what it may set. Read `share.ts` before adding a tile.
  - `src/renderer/remote/` is the phone's page: the same `ControlPanelView`, over stores that hold only the
    panel. `mirror.test.ts` fails if the panel's imports bring three.js, Tone or the database back.
  - The flow keeps running while a phone is in, and the host goes by a worker's clock: a hidden page's own
    timers run once a second.
- **A Knob with its own Min and Max** set wild values from the panel (#58, merged to `main`, as is #57). Both
  are merged back here.
- **A release checks the player's libraries**: signed as ours, and loading (`latch check`).
- **CI is green at 06ce6e12**, and `player.yml` built all four platforms, Windows for the first time.
- **Checked:** two Chrome tabs through the real relay, in the dev server and the production build. Every
  tile type but the file and picture ones, Play and Stop, a reload, a 390 px screen, turning it off. With
  LATCH's window hidden: 250 fader moves and 25 presses all arrived, 180 ms in the median. The phone's page
  is 166 KB gzipped with the CLASP client.
- **Not checked:** a real phone (latch.design has no `/remote` until this branch ships; the desktop app's
  link points there); the phone's own screen locked and back; scenes from the live page; more than one phone
  through the relay (the tests have several); Safari. One stall of about 1.4 s, everything arriving in
  order after it, wasn't explained and didn't come back in two more runs.
- **Next:** the plan's "Alongside" list: the repo diet, the structure fixes, Control Panel items 5–7. The
  homes for the CI-built runtimes (they expire from 2027-03-21) wait on his yes to a public release.

## 2026-12-27 (night): a docs site, a wire-loss fix, and a desktop app with everything in it (branch `rust-rework`)

- **The docs are a site**, for latch.design/docs: VitePress over `docs/`, built by `npm run build:web`.
  Guides for getting started, the editor, the Control Panel, sharing and how it runs are new, with
  pictures. `docs/agents/` isn't on it. `tests/unit/docs/links.test.ts` checks every link and heading.
- **Switching tabs could delete a flow's wires**, and autosave kept that (#56, merged to `main`). Vue Flow
  writes its own objects into the flow it shows and reuses one it holds for the same id, so flows whose
  wires share ids (`e1`, `e2`, as language models write them) rewrote each other. `useOwnElements` gives a
  flow its own copies as it leaves the canvas. Anything else that keeps `flow.nodes` or `flow.edges` of a
  flow off the canvas has the same trap.
- **The desktop app comes with its runtimes and MediaPipe's models** (`scripts/pinnedFiles.ts`): named by
  hash beside the page, read first by `pinnedFetch`, checked as a download is. A browser still fetches each
  on first use. `LATCH_OFFLINE=1` builds from what's on disk. Kokoro stays opt-in and isn't in it.
- **Both builds carried 55 MB nobody loaded** (ONNX Runtime's binaries, copied out by the bundler), and the
  desktop page wasn't minified. Fixed here, and on `main` as #57.
- **The player builds on Linux and both Macs.** Windows got further: its C++ library wants clang 22, so the
  voice engine's glue does without it.
- `npm run typecheck` covers the build configs and `scripts/*.ts` too.
- **Checked:** the built desktop app with every outside host unreachable: Sentiment, Audio to MIDI and both
  MediaPipe vision nodes ran from its own copies. The docs site in Chrome, both themes, desktop width.
- **Not checked:** FFmpeg and the Emulator from the app's own copies (this Mac has no copy to build from, so
  CI's builds are the first with them); the docs site on Netlify or at phone width; a packaged app since the
  page is minified.

## 2026-12-27: kiosks play natively, and a flow exports as an app (branch `rust-rework`)

Phase 3's slices 5 and 6. The plan's table has the state of each.

- **Kiosk mode on `latch`** (Settings → Kiosk → **Play It Natively**, off by default): `latch play --kiosk`
  fills a screen and ignores closing, quitting and Escape; the held Ctrl+Shift+Q (⌘⇧Q) ends it with exit
  code 0. Any other end is one to start again: `src/main/kiosk.ts` does, as it does for the page, with the
  editor's window hidden. A flow needs a Main Output for it.
- **Export App** (a flow's tab, desktop): a program that plays the flow by itself. `latch export` makes it
  (`crates/latch-cli/src/export.rs`): a copy of `latch`, the show beside it, and only the assets, custom
  nodes, connections and libraries the flow uses. 59 MB for Comet Dodge, 207 MB with every library.
  `docs/EXPORT_APP.md` is the page for people. From the app it's for the system it runs on; `--player`
  makes another system's, once releases carry those players.
- **A flow handed over goes with its own connections.** Right after opening a flow, the live ones were
  still the previous flow's (Play natively had this too). `connectionsOf` in `usePersistence.ts`.
- **Keep Screen Awake did nothing natively.** It holds now, for Main Output, Output Windows and kiosks
  (`latch-net/src/awake.rs`: `caffeinate`, `systemd-inhibit`, or Windows' own call).
- **The first builds elsewhere:** both Macs built. Linux failed on `screen` (its PipeWire binding wants a
  newer one than Ubuntu 22.04's), so its player goes without. Windows failed on bellows' C++, which needs
  clang: it's built with `clang-cl` now, and the build names every crate that fails, not the first.
- **CI's native replay failed at 41f7717d** on two Emulator frames: the TypeScript side tears the game down
  before its sound since the buttons work. Rust does too now.
- **Checked:** in a packaged app on Apple Silicon: a kiosk at 60 fps, killed and started again, left
  cleanly; the Export App dialog. The exported app itself, opened as Finder opens one: its own name in the
  Dock, a clean quit, the screen held awake while it plays.
- **Not checked:** the kiosk for longer than seconds, or on a second display; an exported app on another
  computer; the export dialog's folder picker in the packaged app (a test stands in for it); any hardware.
- **Next:** what `player.yml` says of Windows and Linux; permanent homes for the MediaPipe, FFmpeg and
  emulator builds, whose CI artifacts go on 2027-03-21.

## 2026-12-26 (late): the desktop app plays flows natively (branch `rust-rework`)

Phase 3 is under way. The plan's phase 3 section has the slices and their state.

- **`latch play <show>`** plays a flow as a visitor sees it: windows, the wall clock, until it's closed or
  told to stop. A *show* is a folder with a flow and what it plays with (`show.rs`). It says what happens
  on stdout (`events.rs`), not every frame's outputs. `stop` on stdin, Ctrl-C or a service manager's stop
  end it as the Stop button does; `latch run` gets that too, where Ctrl-C used to kill it mid-write.
- **Play natively** (the button beside Stop, desktop only): `src/main/player.ts` writes the open flow as a
  show and runs `latch` on it. The nodes' errors land on their badges. The editor and the player never run
  at once. The page can't name a path, an option or a device.
- **Hardware:** it gets the serial interface, Stream Deck and Bluetooth device picked **this session**,
  never one only remembered from before: `docs/KIOSK.md` promises that. `--serial usb:0403:6001` names an
  interface by its USB ids, so it's found on whatever port it's in.
- **In the app:** `npm run build:player` stages `latch` and its libraries in `native/player/` (207 MB on a
  Mac); Forge copies that into the app when it's there. `player.yml` builds it on each platform, for
  releases and when it changes.
- **Merged:** #55 to `main`, and `main` back here. First download on this branch: 1.18 MB gzipped.
- **Checked in the packaged app** (Apple Silicon, a scratch profile): the editor runs on the Rust core at
  60 fps; Comet Dodge plays natively at 60. A crash is reported, the editor's Play takes over, quitting or
  killing the app ends the show, and its folder (connections' keys in it) is gone after.
- **Not checked:** any hardware through Play natively, a custom node in it, Windows and Linux.
- **Next:** what `player.yml` says of the other systems; kiosk mode on `latch`; Export standalone.

## 2026-12-26 (night): the TypeScript engine is a package (branch `rust-rework`)

Phase 2 of the plan is built. The built-ins' TypeScript executors are in `packages/engine-ts`, one
chunk that a page on the Rust core never downloads. First download: 2.46 to 2.22 MB gzipped.

- **Where a node is now:** its declaration in `registry/<cat>/<id>/node.ts`, its TypeScript executor in
  `packages/engine-ts/src/nodes/<cat>/<id>.ts`, its Rust one in `native/crates/`. New and custom nodes
  still keep both in `node.ts`. `packages/engine-ts/README.md` says what goes where; ESLint lets only
  `engine/tsNodes.ts` and tests import it, and `engine-kit.test.ts` holds each executor to one place.
- **When it's fetched:** on `?engine=ts`, for a type set to **Runs in: TypeScript**, or when the core
  couldn't load. The first frame waits for it. Play pressed before the core has loaded waits for that.
- **Buttons that did nothing on the core:** they reached into the TypeScript node's own state, which is
  empty there. MIDI File Recorder's Record, Stop and Save; the thermal printer's **Print**; the Buzz's
  Test; BLE Characteristic's Read; LLM's and LLM → JSON's **Stop** (it worked for the WebGPU model only).
  The rule now: a button only presses, and the executor takes the press (in `CLAUDE.md`). Every panel
  and action was checked for others; there are none.
- **CI's native replay failed at b78c075d**, on 26 frames: 25 from Agent's test of a real run, which a
  replay can't script (it opts out now), and one from Depth to 3D's Export pressed while stopped (fixed).
  They were missed because CI records the **whole** suite, so a node's `node.test.ts` is replayed too.
  Record those before saying a node replays, not only its stories and the grid.
- **Merged to `main`:** #51, #52, #53, #54, and `main` back into this branch. Nothing else is open but the
  draft, #33.
- **Checked:** the whole suite recorded and replayed natively (145 flows), before the split; the changed
  nodes again after it, natively and on the core. In Chrome, on a production build: on the core only the
  core is fetched; with Add set to TypeScript both are, and they run side by side; with `?engine=ts` only
  the TypeScript nodes are. 60 fps each, no console errors.
- **Not checked:** the buttons on real hardware, plus what the entry below lists.
- **Monaco** loads when a code editor opens (#55, to `main`): over 1 MB of the first download was that.
- **Next:** phase 3, the desktop app.

## 2026-12-26 (evening): every node on the browser's Rust core (branch `rust-rework`)

`native/browser-types.json` lists **408 of 408 types**. `native/unported.json` is empty, and stays as the
place for a new node that has no Rust yet.

- **3D:** the core keeps a scene as data, and `host/three/` shows it as the page's three.js objects.
  Rapier runs in the core.
- **Avatars:** three-vrm runs them all, whichever language loaded one, so Rust and TypeScript nodes can
  move the same avatar.
- **Agent:** `services/agent/agentRun.ts` is the run (the question to the person, the model, the tools),
  used by the TypeScript node and by `host/agents.ts`. The Rust node keeps the rules about starting. A
  native `latch` has nobody to ask, so its Agent runs nothing and says why.
- **Two bugs this turned up, fixed:** LLM → JSON on the core never reached the page's WebGPU model, and
  Character Chat's Remember had no host. Their recordings had passed: the stand-in for "no WebGPU"
  answered as the script did. List the host calls a type makes, and check the page gets them.
- **A test can pass on the wrong engine.** `node.test.ts` files that call `spec.executor` run TypeScript
  whatever `LATCH_ENGINE` says. For the core, use `tests/helpers/hybridFlow.ts` and assert
  `engine.nativeTypes.has(type)`; call `updateGraph` before `start()`, or the run stays on TypeScript.
- **Replaying the flows** (`LATCH_ENGINE=hybrid`, `flows.test.ts`): it takes over an hour, and with
  another heavy job on the machine the OpenCV flows time out. Rerun those alone before looking for a bug.
- **The host loads with the core** (`loadCore` in `core.ts`), not with the app, so the TypeScript engine
  doesn't fetch it. `loadWasm` is the core alone, for a test that mocks the page first.
- **Checked:** all 145 recorded flows on the core (the ones where a splat or a card lands a frame later
  are named in `flows.test.ts`), every native gate, the full TypeScript suite. In Chrome, on the core:
  14 examples with 3D, splats, physics and avatars, without an error, and Agent asking about a goal from
  a wire and stopping at Deny.
- **Not checked:** in the browser, Character Chat on the GPU and Remember, an Agent run with a real
  model, and the camera and microphone flows (that Chrome profile has no permission). On hardware,
  nothing.
- **Speed in Chrome:** Comet Dodge takes 1.5 ms a frame on the core and 2.8 ms in TypeScript (medians,
  dev server); Merry Main Street, 85 nodes, runs at 40 fps on the core. It couldn't be compared: it asks
  for the camera, and a TypeScript node holds every frame until the prompt is answered.
- **Next:** the TypeScript engine as `packages/engine-ts` (phase 2), then the desktop app (phase 3).
  400 `node.ts` files have one shape, and only 34 share anything between declaration and executor, so a
  codemod can split them.

## 2026-12-26: everything but 3D and Agent (branch `rust-rework`)

`native/browser-types.json`: **364 of 408 types** run in Rust in the browser, from 239 the night
before. Left: 3D (33), the avatar nodes (9), XR Input, and Agent, which was never ported.

- **What moved:** the audio category, connections, language models, sockets, MIDI, serial, DMX,
  CONDUYT, Bluetooth, CLASP, Stream Deck, files, screen sharing, both recorders, FFmpeg, the
  emulator, Live2D, and the nodes that need JavaScript.
- **JavaScript is a host's too.** Function, Expression, CSV, XML, YAML, Schedule and LLM → JSON run
  on QuickJS natively and on the page's own engine in the browser (`Net::script_host`,
  `host/scripts.ts`); Format Number, Array Sort and HTML Select on its `Intl` and `DOMParser`. The
  nodes are written once: only `latch-code`'s `quickjs/` and `page.rs` differ. QuickJS, ICU and
  html5ever no longer reach the wasm (13.1 → 12.0 MB).
- **Buttons:** an action stays in the page, on the app's own service, whether the flow plays or not.
  The Rust node follows that service (`deck_held`, `display_held`, `file_service`) or hands it its
  frame (`take_frame`, the recorders).
- **Big files stay in the page:** FFmpeg's jobs pass Blobs by handle.
- **Mixing engines, the limits:** set all bellows types, or all CONDUYT types, to one engine
  together, since each engine keeps its own transport or board; FFmpeg on both loads FFmpeg twice.
- **Adding a domain:** one `host/<name>.ts`, one `page_net/<name>.rs`, a line per call in `mod.rs`.
  `npm run build:core -- --no-opt` for the edit loop; a normal build before measuring or replaying
  flows.
- **Differences from the recordings that are the harness's, not the nodes':** listed in the plan
  under phase 1.
- **Not tried on hardware:** MIDI, serial, DMX, CONDUYT, Bluetooth and Stream Deck through the core.
- **Next:** 3D. The nodes keep a scene in Rust (`latch-core/src/three`); the page needs a mirror of
  it in three.js. Then the avatars, XR Input and Agent.

## 2026-12-25 (late night): the browser's host, domain by domain (branch `rust-rework`)

He asked for an audit, the handoff, then as much of phase 1 as possible, with the concerns kept
apart. `native/browser-types.json` lists what runs in Rust in the browser: **239 of 408 types**, from
145 at the start of the session.

- **What moved:** fetch and picked files, pictures, the camera, every shader and image node that was
  waiting on them, the output windows, OpenCV, MediaPipe's vision tasks, and the AI service's models
  (depth, detection, segmentation, text, embeddings, Text to Image).
- **The host is split by domain**: `page_net/<name>.rs` and `engine/hybrid/host/<name>.ts`, one pair
  a domain, `mod.rs` only passing calls on. The plan's phase 1 says how to add one and how to check
  a type before it moves.
- **Check a type with the stories and with the recorded flows.** The stories run a node alone, and
  the flows found three things they couldn't:
  - *A page node's `<canvas>`* (Render 3D's) reached Rust nodes as nothing, in the app too.
    `host/canvases.ts` gives it to them as a texture and hands page nodes the canvas back. Don't fix
    this in `fakeThree`: Render 3D's output really isn't a `THREE.Texture`.
  - *Nodes that share state with a page node* stay on the page with it: the avatar's drivers and
    Reach wait for the Avatar.
  - *Awaits inside a frame.* A TypeScript node awaits the camera's prompt or a model's load and holds
    the frame; a Rust node looks again next frame, so the flow doesn't stall. Replays pass
    `awaitAnswers: true` to compare the two; the app doesn't.
- **A story can match for the wrong reason:** a host that isn't there answers as the fake does by
  default. List the host calls a type makes before moving it (XR Input stays on the page for this).
- **A mistake to learn from:** a scripted edit deleted the native host's video methods from
  `latch-net/src/live.rs`, and it still compiled, because `Net`'s methods have defaults. Read
  `git diff --stat` after a scripted edit.
- **Checked:** all 145 recorded flows, frame for frame, on the 225 types before the AI ones; the
  stories and grid of each type that moved.
- **Next:** audio (one host for about 60 types: the calls mirror Tone and Web Audio), then
  connections, CLASP, MIDI, serial, Bluetooth and CONDUYT, then the single hosts, the browser
  built-ins (CSV, XML, YAML, Expression and the rest need host calls), and 3D last.

## 2026-12-25 (night): phase 0, the frame (branch `rust-rework`)

His answers to the plan's three questions: everything stays on this branch until it's done; the
TypeScript version is kept, packaged as an engine that drops in; Rust with hosts by default, and
mixing still works. The plan is revised to that (roadmap 59, 60).

- **The frame:** the editor reads a node's outputs when it shows them (`stores/nodeMetrics.ts`)
  instead of being sent every node's every frame. 2,001 nodes: the core's frame went from 42–71 ms
  to 1.0, the TypeScript engine's from 79–113 to 12.7. `npm run bench` prints the table.
- **Page nodes that answer at once aren't awaited** on the core.
- **Engine kits** (`engine/engines.ts`), and *Runs in* in the Properties panel for a type that has
  both.
- **The builds carry the core:** `scripts/ensure-core.sh` for Netlify; CI and `release.yml` build it
  once and hand the file to every build.
- **Gotchas:**
  - `metrics.get(id)` is one lasting object whose fields are live: read a field to watch it, and use
    `peek(id)` from a timer.
  - After Stop the core has no outputs, so the metrics read them all once just before.
  - A removed node still answers `getNodeOutputs` with its last values until Stop.
  - The whole hybrid flow replay takes several minutes ("Inventory of a Room" alone 31 s); use
    Node 24 (CI's). Node 22.18 twice died in it with a V8 "unreachable code" deoptimizer fault.
- **The browser host has begun** (`page_net.rs`, `pageHost.ts`): Key Input, Mouse & Touch, Phone
  Motion and Location run in Rust in the browser, compared with the TypeScript nodes on the same
  events (`page-host.test.ts`). 144 types now. HTML Select was tried and put back: its parser added
  0.7 MB for what the browser has.
- **A bug of the frame fix, caught:** the bridge dropped a page's object after two frames without
  crossing, and outputs no longer cross every frame. What the engine holds now counts as in use.
- **Checked:** every recorded flow on the core matches frame for frame; in Chrome, live values, values kept after
  Stop, and a type switched to TypeScript and back.
- **Store runs in Rust in the browser too** (145 types). The page's cache stays the only one
  (`Net::store_shared`), so Rust and TypeScript Stores with one name share a value, and the save when
  the page hides and a deleted flow's forgetting work as before. The core calls the running flow
  `__latch_running`: anything a host keeps per flow must go through `HybridEngine.flowInApp`.
- **Netlify builds the core** (wasm-pack must run inside `native/`, where the Rust version is
  pinned). The preview was played in Chrome: on the core, 60 fps, key and pointer values right. Press Play with a real
  click there: a scripted one has no user gesture, and Play waits for the audio to start.
- **Next:** File Open and XR Input, then fetch and files (the rest of 1a).

## 2026-12-25 (evening): CLASP 4.4.0 in both engines, and an audit (branch `rust-rework`)

He asked to move to the latest CLASP, audit the whole repo (bloat, how the two engines are kept
apart, whether the browser runs everything in Rust, how parity is kept, separation of concerns,
docs, a docs site), and say what's left.

- **`@clasp-to/core` 4.4.0** (29e3386e; PR on main): GETs end on their own reply, a GET miss fails
  at once, snapshots don't repeat a value, patterns match as the 5.0 router does, a refused token
  rejects `connect()`. LATCH no longer retries a refused token (pool and connections panel), and
  the tips say so. Needs Node 22.
- **The Rust client follows it** (d8979ea0): latch-net's client and codec ported from 4.4.0's
  `dist` (HELLO features, WELCOME's resume/getid, GET ids on one counter with subscriptions,
  ERROR 201, the snapshot skip, LOGGED, pattern.ts, the builder closing a failed connect). New
  stories record each; all ten CLASP nodes replay exactly; `latch run` passes against a real
  `clasp-router` 5.0 (rust-version 1.89 now).
- **Parity gaps closed:** the hybrid flow test failed open on a missing recording or a core that
  gave up; `native/browser-types.json` now lists the 140 types the browser runs in Rust, tested.
- **Audit:** docs/agents/AUDIT_2026-12-25.md. Stale lines fixed in native/README.md (it said
  nothing used the core), ARCHITECTURE.md's header, CONTRIBUTING's Node version.
- **Gotchas:** `LATCH_REPLAY_ONLY` takes exact node names (a prefix replays nothing and passes);
  the inbox's one-frame pulse means a story needs an empty frame between deliveries; the
  codec cases build HELLO as the client does, so its feature list moved with 4.4.0.
- **His decisions (later the same evening):** keep Mocari; the phone remote on relay.clasp.to; the
  docs site at latch.design/docs (roadmap 56–58).
- **The plan now:** plans/RUST_CORE_EVERYWHERE_2026-12-25.md, the Rust core as the one runner with
  TypeScript nodes kept. Measured: Rust runs nodes 15–20× faster than the TS executors, but both
  engines spend most of a frame copying every output into the editor's store, so per frame the core
  is only 2–3× ahead; a TS node mid-frame costs a full round trip. The `Net`/`Gfx` hosts mirror the
  browser calls, so the browser host forwards to the existing services (textures stay the page's),
  and every node crate but latch-audio and latch-code already builds for wasm32.
- **Next:** phase 0 of that plan: build the core in Netlify and the release builds, the editor
  reading outputs on demand, no await for a synchronous page node, a committed benchmark.

## 2026-12-25 (later): PRs merged, one checkout, the Control Panel continued (branch `rust-rework`)

He said merge the waiting PRs that make sense, drop the worktrees, carry on with the Control Panel,
and look at CLASP's main.

- **Merged into main** (squashed as main's history is, `Title (#N)` + the commit body): #34–#38 and
  #43–#50, after the 13 branches merged together passed typecheck, lint and 5,759 tests; #48 was
  replayed onto main after #46 squashed. Their branches are deleted (and #39–#42's).
- **main merged into rust-rework** (2fd78d03). #37 and #38 were new here. #38's Audio Classifier
  fixes are ported: `'a]capella'` → `'a capella'` and answers landing between Stop and Play
  dropped (`disposed`, as `disposedNodes`). A recording can't show the second (the recorder's Stop
  and Play are one step), so a unit test in `mediapipe_audio.rs` drives the module.
- **One checkout:** rust-rework is checked out in `/Users/obsidian/Projects/lumencanvas/latch`; the
  def, fix, ai, http and pose-people worktrees are removed (all their work was pushed or merged;
  def's vectors, runtimes, pixels, the browser core's pkg and node_modules moved over; submodules
  cloned at the same commits). LATCH's folders went from ~7.6 GB to 3.5 GB. A PR on main is made
  in a temporary worktree from `origin/main`, removed after the push. The dev server runs from the
  checkout on 5197.
- **Control Panel, built** (on rust-rework, and as PRs on main): #51 one bar + stretching cells,
  #52 (stacked on #51) hide/Add/rename tiles from the panel, #53 Note On held until a frame has seen
  it. Checked in Chrome: the bar at desktop and 390 px, hide → Add → show, adding the LFO's
  Waveform. Plan updated: docs/agents/plans/CONTROL_PANEL_UX_2026-12-25.md §1b.
- **CLASP 5.0** (plan §2b): nothing breaks for LATCH today; `@clasp-to/core` 4.4.0 is worth taking
  but on this branch needs the Rust CLASP client ported along (HELLO features, GET ids, callbacks
  once per connection); a refused token should stop LATCH's reconnect loop; `clasp-router` 5.0
  for latch-cli; the relay's scoped tokens fit the phone remote.
- **Next:** the 4.4.0 move with its Rust port; the phone remote once he picks a relay; §2 items 4–7.

## 2026-12-25: Audit; the Control Panel looked into and five of its bugs fixed (branch `rust-rework`)

He asked for an audit, the handoff, and how to improve the Control Panel's UI/UX and operation.
Plan and findings: docs/agents/plans/CONTROL_PANEL_UX_2026-12-25.md.

- **Audit.** CI on 152e4d87 failed in the native replay: #44 had changed the TypeScript BLE
  nodes' not-paired message and the Rust Muse, Buzz and printer still said the old one. The
  message also read "The printer not paired": now "isn't paired" (pushed to #44), and the Rust
  nodes match (re-recorded `net.test.ts`, replayed `muse-eeg`, `neosensory-buzz`,
  `thermal-printer`). #43–#45 green on main.
- **Control Panel, fixed on main as PRs (his to merge) and cherry-picked here:**
  - #46: the XY Pad tile wrote `x`/`y`, the node reads `normalizedX`/`normalizedY` (it never
    moved the node, since January); the Synth tile's Cutoff/Resonance wrote keys the node
    doesn't have, and it listed 6 of 18 sounds. `SynthTile.vue` reads all of it from the node.
  - #47: widgets fit under their labels (Keyboard, Envelope, EQ, Wavetable labels were 0 px);
    the live value sits in the corner (Play used to move every tile).
  - #48 (on #46): right-click maps the panel's own tiles to MIDI or a key; a right-click no
    longer presses or drags a tile.
  - #49: knobs turn with a finger (`RotaryKnob` was mouse-only).
  - #50: scenes save the tiles, not only exposed controls (`utils/controlPanelTiles.ts`). His
    call: it changes what a scene does.
- **Checked in Chrome on the core:** one flow with every tile type; XY drives the node, Moog
  Bass shows its filter knobs, the mapping menu opens on a fader, a scene holds every tile and
  recall moves the XY Pad back. All five branches merge cleanly together and with #45.
- **Proposed, for his decision (plan §2):** play the panel from a phone over the CLASP relay;
  hide/add/rename tiles from the panel; one slim bar instead of three; pages, or delete the
  store's unused groups and actions; tiles declared by their nodes (E4); scrub numbers; a mapped
  badge; Keyboard `noteOn` at low fps; the grid filling a phone's width.

## 2026-12-24 (night): The gallery on both engines; the core is the default (branch `rust-rework`)

He tested the local server: a recursion error opening Merry Main Street, the printer paired but
not printing, devices needing pairing again after a reload, and no telling which engine ran
(Controls drops `?engine=rust`). Details in docs/agents/plans/BROWSER_CORE_2026-12-24.md §3–§4.

- **Gallery pass** in Chrome, all 96 examples without a model, on the core and on TypeScript, the
  camera and mic faked in the page: the same outputs, badges, errors and console on both. So the
  core is now the default here; `?engine=ts` or `?engine=rust` chooses and is kept
  (`latch.engine`), and the status bar says `Web · Rust core` or `Web · TypeScript`.
- **Fixed, on main as PRs (his to merge) and cherry-picked here:**
  - #43, the recursion: the engine's graph watch was deep over objects Vue Flow writes edge ends
    onto while drawing. It watches what runs (`whatRuns`).
  - #44, Bluetooth: the nodes say a reload lost the device and that
    chrome://flags/#enable-web-bluetooth-new-permissions-backend keeps it (Chrome 150 still has
    `getDevices()` behind it); Stop's "Invalid transition: disconnecting + RESET"; a GATT connect
    that never answers is given up after 20 s so the node retries.
  - #45, printing: a tap on the Control Panel's Trigger tile set the value on and off inside one
    frame, so nothing fired. The tile holds a press 100 ms, as the node's button does.
- **The printer** with a fake cat printer in the page: both engines print the same bytes from
  Snap and Print and the Photo Booth. Not checked on his printer: whether the tile was what he
  pressed, and whether his connect hung (the timeout's case).
- **Testing notes:** his Chrome profile isn't the Claude extension's (his camera grant, flows and
  pairing aren't there); a hidden Claude window stops animation frames (`keepAwake` in tests);
  after HMR the app's modules carry `?t=`, so a console `import()` of the same path gets another
  copy (import the URL from `performance.getEntriesByType('resource')`); delete test flows from
  storage too (`flowStorage.delete`), or each reload brings them back.
- **Models on the core:** YOLO Object Detector (29 MB) and Depth Mirror (Depth Anything v2 small,
  27 MB, through the app's "needs a model" prompt) run, with detections and depth maps out.
- **Open:** the other 9 model examples (an LLM's hundreds of MB among them); output windows and XR
  on the core aren't checked in Chrome (their nodes are TypeScript on both engines).

## 2026-12-24 (later): The browser core audited, in CI; his open calls made (branch `rust-rework`)

He asked for an audit and for me to make the open calls. Details in
docs/agents/plans/BROWSER_CORE_2026-12-24.md §2–§3.

- **Fixed in the browser core** (each with a test in `hybrid-engine.test.ts`):
  - The value bridge kept handles 3600 frames and Rust-made values 120 by time alone: a TS node
    making a fresh object every frame (Texture to Data's continuous `ImageData`, 8 MB a frame at
    1080p) would have had the page hold a minute of them. Now a handle stays while a value the
    engine holds has it (`Engine::held_values`: outputs, overrides), then 2 frames.
  - An edited custom node's definition never reached the core (`latch_defs::add` refuses an id it
    has): `latch_defs::replace`, sent again when it changes.
  - A drag during a run rebuilt the core's graph on every pointer move: the core's document has no
    positions, and an equal one isn't loaded.
  - A core error or panic would have ended the animation loop (the frame driver doesn't catch a
    rejected frame): now it says so and the TypeScript engine runs on (a panic's message is
    logged first).
- **CI**: a `browser-core` job (the core built with wasm-pack 0.13.1, wasm32 clippy, every
  recorded flow and the unit test on it), and the `audio` feature linted and tested in the native
  job. The repo is public, so standard runners cost no minutes.
- **His calls, made**: PRs #41 and #42 merged into main (and main into rust-rework); CI gets both
  jobs; `cargo clean` after each push and when free disk is under 20 GB, not after every commit;
  the Rust core stays opt-in (`?engine=rust`) until a Chrome pass over the gallery (the recordings
  cover what flows compute, not every editor interaction).
- **Speed** (the flows harness, `executeFrame` only): all 145 flows ×1.03 on the hybrid, within
  the noise of a loaded Mac; flows of TypeScript nodes run the same; the subflow budget (≈5,000
  nodes a frame in Rust) 190 → 27 ms a frame. `updateGraph` with no change costs what it costs
  on TypeScript (0.2–0.9 ms) once each definition's JSON is cached.
- **Chrome** (`?engine=rust`, after the fixes): Rule 110 Garden through a drag and a BPM edit
  mid-run, Frutiger Aero at the TS engine's 59 fps with the bridge steady (15 handles), A Day
  Goes By at 60 fps, no errors. Merry Main Street waits on the camera (not granted).
- **CI** on 7177d9dc: every job green, the new Browser Core (wasm) job and the Audio host step
  included, on their first Linux run. Build Electron (mac-arm64) was cancelled with no steps,
  twice on main and once here: GitHub's macOS arm64 capacity ("not acquired by Runner"), fixed
  by re-running the job.
- **Open**: PRs #34–#38 are still his to merge or close; the camera, mic and device flows in
  Chrome with permissions given, then the default; GPU, audio and AI nodes stay TypeScript in
  the browser by design.

---

## 2026-12-24: The Rust core runs in the browser app, TypeScript nodes beside it (branch `rust-rework`)

He asked for the Rust core in the browser app too, with TypeScript nodes (built-in, custom, a
mix) still working. Plan, checks and what they found: docs/agents/plans/BROWSER_CORE_2026-12-24.md.

- **`latch-core`**: the frame can stop at a *foreign* node (a type the host runs) and wait for
  its result: `begin_frame`, `resume` (the next foreign node's `Call`), `give`/`skip`,
  `end_frame`, `late` (a deferred result). A journal tells the host what the engine's own nodes
  did to overrides and what they threw. `frame()` runs the same steps straight through, so
  native runs are unchanged (vectors, flows and the new `foreign` test all pass).
  `Engine::replace_graph` takes an editor's flows as given (its store already synced them).
- **`latch-wasm`** (wasm-bindgen, 2.2 MB release): the engine with 140 node types that need no host
  (math, logic, string, timing, messaging, subflows, data but Store, the control-only inputs),
  the page's clock, time zone, locale and `Math.random`, and a value bridge. Plain data converts;
  anything else crosses as `handle:js#<n>` and comes back as the same object, and a value a TS
  node gives comes back to a TS node `===` itself. `npm run build:core` builds it into
  `src/renderer/engine/hybrid/pkg/` (gitignored).
- **`HybridEngine`** (`src/renderer/engine/hybrid/`) extends `ExecutionEngine`: the core drives
  the frame and calls back for each TS node, which runs through the same `callExecutor` the TS
  engine uses (`executeNode` was split for this; behaviour unchanged, 185 engine tests pass).
  Outputs, badges, the errors log, overrides and node data are mirrored where the editor reads
  them. Opt-in: `?engine=rust` or `localStorage['latch.engine'] = 'rust'`; without the build it's
  the TS engine.
- **Checked**: all 145 whole-flow recordings run on the hybrid engine and match the TS engine's
  frame for frame (`LATCH_ENGINE=hybrid`, drift ≤ 1e-12 from `libm`'s sine); a unit test of the
  bridge and the mirroring; Rule 110 Garden in Chrome at 60 fps, a live edit reaching the sound.
- **Open**: CI for it (wasm-pack plus the recordings would be a job per push; his call on
  minutes); making it the default; the rest of the Rust nodes (GPU, audio, AI) stay TypeScript in
  the browser, by design.

---

## 2026-12-24: FFmpeg, recording, video and its sound run natively (branch `rust-rework`)

FFmpeg's nodes, Record Video, Record Audio and Video Player run in `latch run` through
`latch-host-media`, on an `ffmpeg` binary: `runtime/ffmpeg/<platform>/` (`fetch-runtime.sh
ffmpeg`), else the PATH's. Design and checks are in docs/agents/plans/HOSTS_2026-12-23.md §3.6.
Commits 88ddf4c4 to ec9718c2.

- **FFmpeg's nodes** run a real `ffmpeg` with the same arguments the nodes give ffmpeg.wasm, in
  a folder of their own, with the log, progress and exit code reported as ffmpeg.wasm reports
  them. GIF Maker works end to end: record, convert, probe, save.
- **Record Video**: the canvas's pictures are piped as raw RGBA to an FFmpeg at a constant
  frame rate, by the frame clock. When the encoder falls behind, pictures are dropped instead
  of the flow waiting, as a browser drops them. The output is VP9, VP8 or H.264, by the
  browser's own type ladder.
- **Sound in takes**: `Net::audio_feed` taps a `MediaStreamDestination` with a worklet that
  sends 1024-frame blocks down an unbounded channel. web-audio-api's own destination holds one
  block, so the render thread's bursts would overrun it. A second FFmpeg encodes the sound as
  the take runs (Opus or AAC, in a Matroska part), and the part is copied into the take's file
  at stop. Record Audio is that second FFmpeg alone. Frames counted against the wall clock: none
  lost.
- **Video Player**: `ffmpeg -i` describes the file (`readyState` 1), and a decoder runs from
  `-ss` to raw RGBA behind a two-picture queue. The frame clock moves `currentTime`. A seek
  restarts the decoder; the end loops, or pauses at the length. Videos and cameras share one
  numbering, as the browser's stream registry does. A server FFmpeg can't seek in is
  downloaded once through `latch-cache`.
- **Its sound**: the graph's `MediaElementSource` plays a third FFmpeg's audio track, behind
  about 170 ms of queue, while the video plays, at the element's level. Other rates go through
  `atempo`. As a `<video>` waits for data, the clock doesn't move after a start or a seek until
  the first picture and the first sound are there. A 3 s toned clip put 3.000 s of tone on the
  master.
- **`latch run --camera <file>`**: every camera becomes that video, looping and muted, in any
  build. MediaPipe Face found MediaPipe's test portrait in 297 of 300 live frames, smile 0.94
  (MediaPipe's own test of the still gives 0.95).
- **A pinned FFmpeg per platform**: BtbN's static GPL 8.1.3 for Linux and Windows, from a
  month's last autobuild, which BtbN keeps for two years, pinned to GitHub's sha256. For Apple
  Silicon, which FFmpeg's download page lists no build for, `native/build-ffmpeg.sh` builds
  one from pinned sources for macOS 12, linking only the system (26 MB). The ffmpeg workflow
  runs it; CI's run is pinned in `fetch-runtime.sh` (its artifact lasts to 2027-03-23).
- **Video Send** follows main's #39 natively (ec9718c2): a render target's texture is read back
  through `gfx::drawable`, so a shader's output is sent.
- **Save File** wrote `{}` for a Blob (a recording, FFmpeg's output); it writes the bytes now.
- **main**: #39 (Video Send) and #40 (Top K) are merged, and merged into this branch. #41 fixes
  Phone Motion ignoring a shake in the page's first 400 ms, which is what failed #40's CI. The
  native port already started at -Infinity.

- **Screen capture** (e31d51a6): `latch run --screen main|<n>` with latch-net's `screen`
  feature shares a screen, pressing each Screen Capture's Pick (`--press <node>:<button>` presses
  any button). xcap on macOS 13+, Windows and Linux. On macOS 12, ScreenCaptureKit never delivers a
  frame, from Swift as well, so `CGDisplayStream` is used. 2880 × 1800 at 48 fps in release, after
  removing three CPU copies every camera or screen frame paid (an opaque full-size drawImage is
  copied, an opaque canvas read as it is, rows flipped whole): this also helps Webcam effects and
  Text Overlay.
- **Location**: `--features location` (CoreLocation) and `--position <lat>,<lon>[,<m>]` (any
  build). macOS gives a fix only to an app: run bare from a terminal it's refused with no prompt,
  even with an embedded Info.plist. `native/bundle-macos.sh` makes "LATCH Runner.app" for that
  (located in 2.1 s, 64 m). Windows and Linux have only `--position` so far.
- **The emulator** (32e2a693): `latch-host-retro`, a libretro frontend written on libretro.h's
  ABI, each game in a helper process (`latch __retro`, the same binary) so a crashing core can't
  take the flow down. The picture is a camera-like stream, and the sound plays through the graph.
  The ROM is the node's library asset, or `--pick <node>=<rom>` (loaded at once). The core is
  EmulatorJS's default for the system. Checked with a NES ROM assembled in the test (red, green
  on A, 440 Hz) on fceumm built from its pinned commit, through the host test and live through
  `latch run`. `native/build-cores.sh` and the cores workflow build the nine cores for macOS
  arm64 and Linux x86_64/arm64; `fetch-runtime.sh retro` takes them once a run is pinned.

**Open**: macOS FFmpeg on Intel; drift correction between the frame clock
and the audio clock over long videos; then the screen's sound, xcap checked on macOS 13+, Windows and Linux, location on Windows and Linux, the emulator's cores pinned (and Windows's), Agent, and the hardware-bound items last.

---

## 2026-12-23 (evening): Live2D draws natively, on Mocari (branch `rust-rework`)

The Live2D node runs in `latch run` (built with `gpu`) through `latch-host-live2d`. Design and
numbers are in docs/agents/plans/HOSTS_2026-12-23.md §3.5; Mocari's vendoring record is in
native/third_party/mocari/LATCH.md. Commit d8941dd0.

- **The licence rules out a port.** The browser runs Live2D's Cubism Core (closed) and Web
  Framework, and the Live2D Open Software License forbids porting the Framework (§5.1) or
  using a derivative of it with competing software (§5.7). So the host runs **Mocari** 0.4.3
  (MIT, pure Rust: moc3, deformers, motions, expressions, physics, pose, a wgpu renderer). It
  is vendored and bumped to wgpu 31.
- **Ayagami is parked.** Ayagami 0.2.1's core is closer to Core: 6e-6 against Mocari's 2.7e-3
  in model units, measured on Natori over eight parameter sets. The node's pictures aren't
  deterministic, though (random blinks and idles, the frame's dt), and Mocari's error doesn't
  show at the tolerance pictures are compared by. The adapter and its test are kept outside git
  as evidence. Ayagami takes no PRs, so its opacity-clamp finding would go upstream as an issue
  at most.
- **The frame follows `runtime.ts`'s order**, built from Mocari's pieces with LATCH's own blink,
  breath, look follower and parameter save/load. Mocari's `ModelAnimator` resets parameters, puts
  lip sync before physics and eases the look exponentially, so it isn't used. Motions don't
  loop, because the browser ignores `Loop: true` (measured in Chrome).
- **Matching Chrome's picture**: two patches to Mocari, premultiplied textures (Skia's rounding)
  and a mip chain sampled linearly. On Natori (three drives, 512²), the mean channel difference
  went from 1.1 to 0.06 in 255, and pixels more than 8 off from 4.5% to 0.2%. The rest is edge
  antialiasing: Chrome's canvas has MSAA and this one doesn't. The check is the ignored
  `tests/picture.rs`.
- **Live**: all three gallery flows load Natori from GitHub (about 3.7 s) and report "Natori: 8
  motions, 11 expressions". In release, talks and face-puppet hold 60 fps. hears-you gets 26 fps
  because of its **Text Overlay**: native canvases rasterise on the CPU, so drawing a 1280×720
  texture into one reads it back and redraws it, about 18 ms a frame. The browser's Text Overlay
  does the same draw on an accelerated canvas. Any flow with a Text Overlay over a texture pays
  this. A fast path in latch-canvas for a full-canvas drawImage is the follow-up.
- **Tooling**: Mocari has a `rustfmt.toml` that turns formatting off, because `cargo fmt --all`
  formats path dependencies even when they're excluded from the workspace. tiny-skia is
  optimised in the dev profile (pixels unchanged).

**Open, in the plan's order**: the FFmpeg sidecar (Record Video, Video Player,
`--camera <file>`); screen capture and location; the emulator; Agent; hardware-bound last. Also
the Text Overlay fast path, MSAA for Live2D if a picture ever needs it, a Chrome comparison for
MediaPipe, a live `latch run` of the AI flows with the camera, the segmentation mask forward,
the Electron check of the custom-node examples, and offering the custom-node changes to main as
a PR.

---

## 2026-12-23 (later still): the AI service runs every CPU task, each compared with Chrome (branch `rust-rework`)

Every task the browser runs on its CPU rung now runs in `latch-host-ai`, and each was set beside
Chrome's own worker on the same input (`aiInference.setUseWebGPU(false)`, PNGs not JPEGs; method
and numbers in docs/agents/plans/HOSTS_2026-12-23.md §4). Commits 3b8b6ca2 to 283d643d.

- **Exact or within float noise at fp32**: depth (99.998% of pixels exact), embeddings (max
  1.4e-7), SmolVLM's caption word for word, T5's German, Whisper's and Moonshine's transcripts,
  TrOCR's text, Silero VAD (2.3e-6 a frame), Audio to MIDI (same notes and drum hits, the .mid
  byte for byte), Split Stems (about 100 dB SNR against Chrome's WebGPU run), SlimSAM (a point's
  mask 28 pixels of 720 000 off, all on its edge; Segment Everything the same 7 segments).
- **q8 and q4 drift** between ONNX Runtime and ORT-web (last-bit kernels flip the dynamic
  quantisation): labels and boxes agree, scores by about 1e-3, SmolVLM's q4 answer parts after a
  dozen words. fp32 matches, so the difference is the runtimes', not the port's.
- **New tasks**: Feature Extraction; Image Classification; Object Detection (DETR, YOLOS,
  RT-DETR, D-FINE) and Detect Objects (Live); captions and VLA on SmolVLM (Idefics3's tiling and
  prompt), captions on TrOCR; Text to Text (T5); Silero VAD streams; Audio to MIDI (@hackbuild/notes
  ported, drums and tempo on his `hackbuild-audio-dsp` crate at the 0.1.2 wasm's commit);
  Split Stems (htdemucs, cancellable between segments); Segment Anything and Segment Everything
  (SlimSAM, the embedding kept per node); Moonshine.
- **Fixes on the way**: the repetition penalty now multiplies in f64 as JS does; a model thread
  that panics answers its job with the panic instead of leaving the node waiting; jobs report
  their own progress (`infer_progress`) and it clears only once the answer is taken; the image
  processor pads; `latch-cache` checks pinned downloads' SHA-256 (`fetch_pinned`); Segment's
  nodes read a live host's bytes as well as a recording's numbers.
- **Main**: PR #40 passes Image Classification's Top K as `top_k` (the worker sent `topk`, which
  transformers.js ignores, so every classification gave 5). He merges.
- **Not on the CPU in the browser**, so not native yet: Janus (Text to Image), LFM2-VL, Qwen 3.5
  and Gemma 4 run on WebGPU only.

**Open, in the plan's order**: Live2D; the FFmpeg sidecar (Record Video, Video Player,
`--camera <file>`); screen capture and location; the emulator; Agent; hardware-bound last. Also a
Chrome comparison for MediaPipe, a live `latch run` of the AI flows with the camera, the
segmentation mask forward, the Electron check of the custom-node examples, and offering the
custom-node changes to main as a PR.

---

## 2026-12-23 (later): hosts begin (MediaPipe, the microphone, the AI service), custom nodes in JavaScript, TypeScript or Rust (branch `rust-rework`)

He asked for a deep audit, a plan to make the hosts real (every prompt approved), and custom nodes
that stay easy, in TypeScript too, or Rust, or both. Plan of record:
docs/agents/plans/HOSTS_2026-12-23.md (audit, architecture, the hosts in order, how each is
checked, what isn't possible). Commits bf28a07c, f99c8021, 1a233e40, 058ad81e, then the AI
service (c9876fa6, a7872244, 52d7bdc2 and the two after).

- **CI's Bubble Garden failure** (Linux only): QuickJS's `Math.hypot` is the platform's C hypot,
  a last bit off V8's on glibc. Function nodes now get V8's (`latch_value::number::js_hypot`, all
  its arguments), and acosh/asinh/atanh from libm. The four flows using hypot replay exactly here.
- **Host architecture**: per-service traits in `latch_core::host` that `Net` forwards to
  (`mediapipe_host()`, `video_frame()`), pictures crossing as `Frame`; one crate per host
  (`latch-host-mediapipe`), `latch-cache` for model downloads and runtime libraries. Nodes and the
  replay fake are unchanged.
- **MediaPipe** (`latch-host-mediapipe`): the C API 1.3.0 opened at run time (libloading), seven
  tasks in VIDEO mode, the browser's own models. On MediaPipe's test pictures it finds the
  portrait's face (478 landmarks, smile 0.95), the thumbs-up (right hand, Thumb_Up 0.70), people
  and cats (`tests/pictures.rs`, ignored). Live with the camera: 600 frames, no errors, every task
  loaded; the room was empty, so nothing to find (the frame checked: `latch-net/tests/camera_frame.rs`).
  Not compared with Chrome yet. The pose task reports a pose in every picture, cats included: see
  whether Chrome does.
- **Microphone and capture**: `mic_request` opens the default input (web-audio-api's
  `get_user_media_sync` behind catch_unwind) as Tone's UserMedia; capture contexts listen through a
  worklet that hands on 2048-frame mono chunks. Live: the mic level reads the room (−52 to −76 dB),
  MediaPipe's audio classifier says Silence/Glass from its chunks.
- **Custom nodes** (plan §2.2): `custom-nodes/<pkg>/definition.json` with `executor.js`,
  `executor.ts` or `executor.wasm`, in the app and in `latch run --nodes <dir>`. JS runs in
  QuickJS with the app's whole ctx; TS is stripped (Electron's `stripTypeScriptTypes`; natively
  swc's, which Node's amaro wraps); WASM speaks a JSON ABI (`latch_alloc`, `latch_run`, optional
  `latch_abi`), wasmi natively with a 1 s frame limit. `latch-node-sdk` writes the ABI for Rust
  (an 80 KB module). `compileExecutor` now takes helpers before or after `export default` and
  async executors (before, the export had to open the file), in both hosts. Example: an LFO
  through a TypeScript Scale and a Rust Smooth (`native/examples/custom-nodes`).
- **The AI service** (`latch-host-ai`, plan §3.4): `ort` on ONNX Runtime opened at run time, the
  browser's ONNX files from the same hub, each task's pre- and post-processing ported from
  transformers.js 4.3.2. **ONNX Runtime 1.26.0, pinned everywhere** (`fetch-runtime.sh
  onnxruntime`, sha256-checked). Measured here: 1.20.1 can't read today's 4-bit exports
  (`GatherBlockQuantized` `bits`); 1.22–1.26 call two libc++ pieces from macOS 13.3 (`to_chars`
  for floats, `__libcpp_verbose_abort`), so on macOS 12 the host loads a copy pointed at a shim
  that adds them and re-exports the system's libc++ (`compat/macos12.c`); 1.27 on need `std::pmr`
  (macOS 14). Done and checked on still pictures (`tests/service.rs`, ignored):
  - Depth (Depth Anything V2): the map at the picture's size, the same on a second run.
  - Sentiment: "I love this!" POSITIVE 0.99988, the worst-film line NEGATIVE 0.99973.
  - Text Generation: decoder-only with the KV cache; chat templates on minijinja set up as
    `@huggingface/jinja` is; the browser's logits processors in its order; top-k multinomial
    sampling; chat models told by id (`isChatModel`). Gemma 3 270M answers a prompt, a
    different sentence each run, ending at its end token.
  - Speech Recognition (Whisper tiny.en): the log-mel features through transformers.js's own
    FFT (radix-4 under a chirp-z transform, checked against a direct DFT), the encoder once,
    the merged decoder with the encoder's cache kept after step one, `_decode_asr`. A
    sentence spoken by macOS `say` comes back word for word (6.1 s of audio in 2 s, debug).
    ONNX Runtime 1.26 can't optimise its q8 decoder (the MatMulNBits rewrite of a tied
    embedding), so a graph that fails to load loads again with QDQ fusions off.
  - YOLO (yolov10s): the four animals boxed in the cats-and-dogs picture, 2.2 s a detection in a
    debug build. The model itself calls the corgi and the poodle cats (raw rows: cat 0.93, dog
    0.0025); see whether Chrome does.
  `latch run` loads a model when a node needs it. None of it compared with Chrome yet.
- **Gates**: this round's failures were the machine (load average 126): the flows the vitest run
  recorded under it (a stack overflow in Depth Show, a timed-out Frutiger Aero) replay exactly
  when recorded alone. The registry test now skips custom nodes' executors, which a package makes
  when a flow runs.
- **Process**: disk ran out mid-test (another project's release build plus ours); gates now run in
  this worktree with `CARGO_INCREMENTAL=0` and line-table debug info (`gates-15.sh`). Don't run
  anything heavy beside them: under load, the vitest recordings break.

**Open, in the plan's order**: the AI service's other tasks (Feature Extraction,
Classification, DETR, Captioning, VLA, SlimSAM, Silero, Audio to MIDI, Split Stems, Text to Image
last) and a Chrome comparison of the five done (inputs staged in `native/vectors/_ai/`); Live2D; the FFmpeg sidecar
(Record Video, Video Player, `--camera <file>`); screen capture and location; the emulator;
Agent; hardware-bound last. Also: Chrome comparison for MediaPipe; a live check of the example
packages in the Electron app; the segmentation mask isn't forwarded yet; offer the compile-rule
change and executor.ts/.wasm to main as a PR.

---

## 2026-12-23 (late): the audio host: `latch run` plays the audio graph (branch `rust-rework`)

Every audio node was native only as the calls it makes; on a live host they were silent and every
analyser read silence. `latch run`, built with `--features audio`, now plays them on web-audio-api
1.8 (MIT, cpal), and `--wav <file>` renders what the master played to a 32-bit float WAV with no
device (the `"none"` sink, captured by a pass-through worklet). Plan and per-step notes:
docs/agents/plans/AUDIO_HOST_2026-12-23.md. Commits 3474e4f5, a403fcd1, 092db687, 912c93a4,
bd2cda3d, 53f192b2.

- **Built**: the context, names and connections; Gain, Signal, Oscillator, PeriodicWave; the
  readings (analyser, Meter, FFT, Waveform, an envelope's level, a compressor's reduction);
  bellows' kernel (`latch_audio::kernel::Kernel` in a worklet, as bellowsjs runs it); Tone's
  Filter, PanVol, Panner3D, WaveShaper, Follower, AmplitudeEnvelope, Compressor, Noise and the
  wet/dry effects (FeedbackDelay, Distortion, BitCrusher, Reverb) as Tone builds them; Player and
  `decodeAudioData` (symphonia, resampled); LATCH's tap, PCM tap and Looper worklets; Audio Code
  (`latch_core::net::AudioScript`, latch-code's QuickJS, given by the CLI).
- **Checked by ear-free measurement**: a 440 Hz −6 dB sine reads 440.0 Hz and −8.97 dB on Audio
  Analyzer; Endless Melody, Melody Synth, Orbiting Sound, Pattern Garden, Crushed Strings, Loop
  Station (records, closes on the bar, plays back; Loudness −23 LUFS), Sound City, Year of
  Weather, Comet Dodge, Rule 110 Garden, Bellows Progression and Frutiger Aero all play, no NaN;
  a looped WAV from a `data:` URL plays at its pitch and level. Not compared with Chrome yet.
- **Traps**: an online context builds its HRTF database when made (5 s unoptimised; the engine,
  DSP and decoder crates build at opt-level 3 in dev); bellows routes direct outputs back into
  direct inputs, a cycle web-audio-api mutes without a DelayNode (each kernel input goes through a
  DelayNode of 0, one quantum in a cycle, as Chrome plays it); a WaveShaper's curve, an IIR's
  coefficients and a buffer source's buffer are set once (swapped whole inside a `Slot`); Chrome
  gives an unconnected worklet no input channels (the host tracks what feeds each one).
- **Differences**: a block of Audio Code past 50 ms stops it with an error (Chrome would hang);
  a 44.1 kHz file of 22050 frames resamples to 24001 at 48 kHz (Chrome 24000).
- **Not built**: the microphone (no prompt without his say), media element sources (no video
  host), bellows' voice probe (Singer's), the Chrome tolerance check. CI doesn't build `audio`
  (cpal needs ALSA headers on Linux); adding it to ci.yml waits on his answer about CI.

---

## 2026-12-23 (night): FFmpeg, Record Video, Record Audio, Screen Capture, Text to Image, the two Segment nodes, Audio to MIDI, Split Stems, Video Player, the Emulator, CLASP Video Receive and Send, Location and Phone Motion native; every shipped flow replays (branch `rust-rework`)

**State.** 407 of 408 node types native (Record Audio, Screen Capture, Text to Image, Segment Anything, Segment Everything, Audio to MIDI, Split Stems, Video Player, the Emulator and CLASP Video Receive and Send are new, below), and all 111 shipped flows replay exactly (new: GIF Maker,
Record → Delay → Stop → Convert to GIF → Save and Probe; Merry Main Street and Cookie Clash, on
the three.js bridge below). `native/flows-waiting.json` is empty. 1 node left: Agent, which no
shipped flow needs and which waits on his call (it edits the flow it sits in).

**Location, Texture Display, Phone Motion** (040958f5, 4884bbe0): Location on `Net::geo_*` (no
host by default), Texture Display's preview the texture last drawn (at most 30 a second), Phone
Motion on the page's shared readings (kept across Stop, heard while a node holds the sensors).

**FFmpeg** (dfd6b1e1, e670dc1c): `services/media/ffmpeg.ts` and `registry/ffmpeg/shared.ts` are
one module (`latch_nodes_pure::ffmpeg`): one job at a time, loaded on first use, reset stale-proof,
results kept by place across Stop. Values have Blobs; the recorders know a Blob's bytes
(`fakeBlob.ts`, `$blob`, `{ $blobs }` for a cached list). ffmpeg.wasm is faked (`fakeFfmpeg.ts`),
the replay mirrors it, and its script is read as an answer lands. Extract Frames writes a zip as
fflate's stored Zip does, its times read between frames (`ffLanded`'s `dateNow`); Frames to Video
reads a list or a zip (`latch-net/src/zip.rs`, shared with Live2D) in `Collator::numeric` order.

**Record Video** (`latch_nodes_pure::outputs::{record_video, capture}`), on `Net::record_*`:
- A take is the host's recorder on the node's canvas (`record_start` with the canvas, its fps and
  size, the audio, the bit rate; `record_stop`; the file through `record_answer`); a PNG sequence
  is each frame's `record_png`, zipped as Stop or the stop trigger ends it.
- The clock is read only where the page reads it: a take's start after the recorder is made (none
  when it fails or there's nothing to record), file names and zip times as the file lands.
- Fakes: `fakeRecorder.ts` (MediaRecorder, `captureStream`, `toBlob`'s encoder; `recTypes`,
  `recFail`, `recLanded`), fakeGfx's `blitToCanvas`, fakeAudio's tracks. 4 stories, 52 frames
  exact; sabotage of the blit's resize (16 frames) and the zip's times was caught.
- Two recorder changes every button node shares: a button's action runs inside the watch
  (`watchActions`), so what it reads is the frame's; and Stop's own `Date.now()` reads are logged
  (`stopDateNow`) and handed back by the replay (`stop_dates`). The other seven button nodes'
  recordings came out the same (Conduyt Board's epochs moved) and replay exactly.

**Flows** (`flows.test.ts`, `flows.rs`): the recorder has FFmpeg, the recorder and blob URLs as
the stories name them (`FakeFiles`); FFmpeg and Record Video settle after they run, as the model
nodes do; their answers land as a frame begins (`ffmpeg_frame_start`, `record_frame_start`), at
the frame's `Date.now()`.

**Record Audio** (`latch-nodes-pure/src/outputs/record_audio.rs`): a compressed take is the host's
recorder on a stream of the graph (audio only, Record Video's calls); a WAV take is a PCM tap
(`latch-pcm-tap`, as Audio Player's recording), started after the frame that asked, its blocks
joined and written as bellows' `encodeWav` does (`latch_core::wav::encode16`). Its state is the
module's, so a take that Stop or a deletion ends still lands: a compressed file as a later frame
begins, a WAV once a block comes after the stop (or 200 ms on). The recorder logs the clock a WAV
landing reads before the frame (`pcmDates`). fakeAudio's `Tone.connect` now throws Tone's own
error for a source that isn't a node, which both recorders show: Record Video natively treated
such a value as LATCH's sound, and now fails as the app does (a new frame checks it). 4 stories,
48 frames exact; sabotage of the start's clock read, Stop's saving, the arrival check and the WAV
rounding caught. Not covered: the Record and Stop *buttons* on a WAV take (their actions wait on
real timers, which a story's runner would hang on; they share the trigger's code).

**Screen Capture** (`latch-gfx/src/screen_capture.rs`): Pick screen asks the host
(`Net::display_open`, `getDisplayMedia`'s answer: a stream numbered with the cameras', its size,
surface and whether its sound came); the share's `<video>` is drawn on the node's canvas each frame
as a camera is for an effect (`latch_core::gfx::video_source`, split out of `effect_source`), and
shared sound is a `MediaStreamSource` into a Gain. A share ends on Stop sharing, a newer pick, its
own Stop sharing (`Net::display_ended`; the fake logs `displayEnd`), Stop or deletion. Fakes:
fakeCamera's `getDisplayMedia` (`{ display }`, `{ displayFail }`, `{ displayEnded }`), fakeAudio's
`createMediaStreamSource`. 2 stories, 19 frames exact. The host behind it (ScreenCaptureKit, which
asks for Screen Recording) isn't built.

**Text to Image** (`latch-nodes-pure/src/ai/text_to_image.rs`): `generateImage` through
`Net::ai_infer`, its progress through the new `Net::ai_infer_progress(ticket)` (per ticket, so it
can't take YOLO's download reports, which stay on `ai_detect_progress`). The picture is put on
the node's canvas and published; the state is a `Shared` (`Pictures`), so a picture still being
made at Stop or deletion is taken as it lands and dropped, not left in the host. The recorder now
writes a canvas a node made into a texture as that texture (`uploadedAs` in fakeCanvas, after
`copyOf`), which is how the preview (`_display`, the canvas) is checked: natively the canvas and
its texture are one surface. SAM and Segment Everything show their canvases the same way. 2
stories, 380 frames exact; sabotaging the progress order and the after-landing report both failed.

**Segment Anything and Segment Everything** (`latch-nodes-pure/src/ai/segment.rs`): in the AI module beside
Depth and the detectors (its cache, pending runs and disposed nodes, so their Stop quirks hold: an
answer asked before Stop lands after Play, and its `finally` clears the pending flag of the run
asked since). New host calls: `Net::ai_segment` (the picture's pixels, the point, whether the
worker may reuse its embedding) answered through `ai_infer_answer`, and `Gfx::texture_pixels`
(`threeTextureToImageData`'s pixels), since the cut-out is made of the picture read. In the fake a
texture's read-back pixels are now noise seeded by the texture and size
(`texture#<name>@<w>x<h>`) instead of a throw; the harness makes the same. 2 stories plus the grid,
1340 frames exact; sabotaging the pending quirk, the resampling of a smaller mask, the black
background's alpha and the reuse flag each failed. Segment Everything shares the landing, the
read and the upload; its maths is the worker's (`SegmentWhat::Everything`), the node's is the
fingerprint that keeps a still picture from being sent again, the list and the three textures
(segments, overlay, mask from the bitsets or the label map). 948 frames exact; sabotaging the
bitset masks (once the story's masks differed from the label map), a label past the segments and
the still-picture check each failed.

**Audio to MIDI** (`latch-nodes-pure/src/audio/to_midi.rs`): the file by URL or from the library,
fetched, decoded at 22.05 kHz by the host and mixed to mono, then a new host call,
`Net::ai_audio_to_midi` (Basic Pitch in the worker, which loads its own model; its progress
through `ai_infer_progress`). The answer's notes are rounded with `toFixed` as the app does, the
.mid is named with the clock read as the answer lands (the fake's AI landing now logs `dateNow`
when something reads it; `Net::ai_date_between_frames`), added to the library and/or saved. After
Stop a load under way still fetches and decodes, as the app checks its job only after
`decodeMono`; an answer still being heard is dropped. 3 stories plus the grid, 907 frames exact;
sabotaging the orphaned loads and the hand-over after the frame both failed. In the stories'
runner it is one of the `MODEL_NODES` (settled after the frame, which lands its decode).

**Split Stems** (`latch-nodes-pure/src/audio/stems.rs`) loads the same way (the loader is shared:
`audio/worker_job.rs`), at 44.1 kHz stereo, then `Net::ai_separate_stems`; each stem lands as a
Tone player on one of the node's four Gains, played together if Play When Ready was on when
Separate was pressed (the app's closures read that frame's controls). Stop cancels a separation
under way (`Net::ai_infer_cancel`, `['aiCancel', n]` from the fake's abort listener) and frees the
players, then the outputs. The fake's Player now takes a buffer (`new Tone.Player(buffer)`), as
Tone does. 3 stories plus the grid, 993 frames exact; sabotaging the cancel and the right
channel's cut and fill both failed. Natively the four start at once rather than 0.05 s ahead (the
fake logs no start time, and a host starts them in one batch). Every node's recordings were made
again after the fake changes and replay exactly.

**Video Player** (`latch-gfx/src/video_player.rs`) plays a file in a `<video>` on new
`Net::video_*` calls: `video_open(url, props)` gives the element's number (counted with the
cameras' streams, so its handle is `video#<n>`), `video_state` answers paused, time, length,
readiness and size, and `video_play`/`video_pause`/`video_set`/`video_close` act on it. The node
keeps the element's properties itself (the TS reads them back from the element), uploads each
frame through `Gfx::video_texture` with no owner (`texture#/video<n>`, the renderer's), and routes
the sound as `MediaElementSource` → Gain → master once there's an audio graph, the element then at
full level and the Gain at the volume (through `setParam`'s same-value check). The fake `<video>`
in tests/helpers/fakeCamera.ts now plays files: a story says what a URL is (`{ videoFile: [url,
[seconds, w, h]] }` or `null` to fail) and when time passes (`{ videoPlayed: s }`, at its rate,
looping or ending paused); loads (`videoLoaded`/`videoFailed`) and ticks (`videoTick`) are logged
as events, and `videoOpen`/`videoSet`/`videoCall`/`videoClose` as calls. fakeAudio's raw context
has `createMediaElementSource`, and fakeGfx names an unnamed video texture `''`. 2 stories plus
the grid, 1156 frames exact; sabotaging the route's remaking for a new element and the seek's wait
for the clip's length both failed. The nodes whose recordings hold a `<video>` (Webcam, the
MediaPipe nodes, Screen Capture and others) were recorded again and replay exactly. No host plays
files yet: `video_open` gives `None` by default and the node then shows nothing.

**Emulator** (`latch-gfx/src/emulator.rs`) drives the emulator its node's surface runs, through
new `Net::emulator_*` calls: `emulator(node)` answers the system and whether a game runs (the
app's is the Vue component's EmulatorJS loader, registered on mount; natively it would be a
libretro frontend, not built), `emulator_call` is the surface's Load/Stop/Reset, `emulator_input`
its `simulateInput`, `emulator_canvas`/`emulator_audio` what the game draws on and sounds through,
and `emulator_teardown(node, remove)` ends the game (with `remove`, the surface goes with the
node). coreMap's tables and `controllerStateToEmuInputs` are ported whole, injected in the map's
order; the canvas is copied into a 2D canvas and uploaded, with a new texture at each new size
(`Gfx::canvas_republish`). The entries are shared state, as the module's map is: Stop keeps the
triggers' and pads' last values, deletion drops the registration. In the recorders a story
registers a stand-in surface for its node (tests/helpers/fakeEmulator.ts: `{ emulator: core }`,
`{ emuReady }`, `{ emuCanvas: [w, h] }`, `{ emuAudio }`; calls `emuCall`, `emuInput`,
`emuTeardown`), drawn by fakeCanvas as its handle `emulator#1`. The recorder's Stop also runs gc
with no node valid, so a story's registration is gone after a Stop, a second teardown with it;
the native entries do the same. 4 stories plus the grid, 2855 frames exact; sabotaging the gc's
removal and the texture's remaking at a new size both failed. Its version-2 `migrate` is native
too, checked on 8 cases in `native/defs/migrations.json`. The CLI test's unported example is now
Agent.

**CLASP Video Receive** (`latch-net/src/clasp/video.rs`) lives in the CLASP pool beside the
connections, as `videoReceiveState` does: its presence and stream callbacks run in `Pool::pump`
as messages arrive, and what its decoder made lands there first (before the sockets' messages,
after the timers). The chunk assembler (`videoChunker.ts`) is ported whole: 30 frames under way,
a 2-second prune, SameValueZero keys, base64 data through `atob`'s forgiving decode. The decoder
is the host's, on new `Net::codec_*` calls (`codec_new`, `configure`, `decode`, `reset`, `close`,
`state`, `take`; the encoder's `encode`, `encoder_supported`, `encode_queue` and `frame_new` are
there for Send), and `Net::canvas_capture` plays the canvas as a `<video>`, numbered with the
cameras. `new EncodedVideoChunk`'s checks (a whole-microsecond timestamp, `key` or `delta`) are
the node's, as Chrome's constructor throws them. No host has WebCodecs yet (`has_codecs` is
false by default: the node outputs its "not available" error).
In the recorders: `tests/helpers/fakeCodecs.ts` is a toy H.264 (a chunk's first four bytes are the
frame's size; `codecFrame`, `codecChunk`, `codecError` land before the next frame); a canvas
stream given to a `<video>` is numbered by the camera fake (`canvasCapture`, `canvasCaptureStop`;
fakeRecorder still makes the stream, and happy-dom's MediaStream gets the `getTracks()` the app
stops it through). Two fixes there touched other recordings: the codecs' landing is clocked like
the fake's other landings, and every clocked stretch now quiets the console, since vitest stamps
each line with `Date.now()` (the recorder already quiets it while a node runs). The 11 recordings
with readings between frames (the CLASP and MIDI nodes) were recorded again and replay exactly.
4 stories plus the grid, 1397 frames exact; sabotaging the prune's count, the assembly error's
peer check and the chunk type check each failed, after two story frames were added to catch the
first two.

**CLASP Video Send** (same file) keeps `videoSendState` in the pool too. Start dials a client of
its own (`<name>-send`, waited for as the frame awaits it, its own ten seconds), takes the session
the relay gives it for the stream address (`_controlUpdates` tells the control, and clears it when
the client drops), configures the encoder at the quality's size (`prefer-software` when the host
says the hardware config isn't supported), announces presence now and every five seconds (a pool
timer that reschedules itself before it runs, as an interval does), and listens for key-frame
requests. Each frame it draws the `<video>` (if it has a frame) or `texture.image` at the
quality's size, encodes it at the quality's frame rate unless five wait (a key frame every three
seconds or when asked), and streams what the encoder made in 16000-byte chunks as it lands
(before the sockets' messages, after the timers). `Io` now reads `performance.now()` too (a frame's
timestamp), and `Gfx::texture_image` answers what a canvas draws of a texture's `image`.
In the recorders: the fakes model `texture.image` for `drawImage` (`fakeCanvas.textureImages`):
a canvas's texture draws as itself, and a render's plain `{ width, height }` throws Chrome's
TypeError. That is a real bug in the TS node (a shader's output never sends; Video Send is the only
code that draws `texture.image`), fixed on main by PR #39 (a render read back the way
`overlayCanvas.drawableOf` does). When main next merges into this branch, the native Send follows
it: `texture_image` gives way to a readback of a render (and the stories gain a render that
sends). The fix worktree has no `node_modules` of its own; for targeted tests there, link def's
(`ln -s ../def/node_modules node_modules`, removed before committing; only the bellows versions
differ). The full suite needs a real directory (`cp -cR`, an APFS clone): Vite won't serve files
outside the root through a link. A story's `intervals: true` fakes `setInterval` too (no other story's
recording changes), and `{ encodeError: true }` makes what's encoded from then land as the
encoder's error. 3 stories plus the grid, 2249 frames exact; sabotaging the frame-rate gate, the
interval's reschedule and the error's stop each failed. The encoder gives no `description` with
Annex B, so nothing native keeps one.

Also: Texture Display's registry entry now says it has no outputs (the full gates' registry test
failed on it, and cargo stopped there: the gates now run cargo with `--no-fail-fast`). Record
Audio is out of the grid (`NO_GRID`): its WAV takes there ran on the page's real clock, so their
length and name changed with each recording and the replay had no dates for them.

**The code nodes' three.js bridge** (`latch-code/src/three.{rs,js}`), for the Village scripts:
- A handle on a wire (`three#<n>`) is, in a Function's runtime, an object over the flow's store,
  one per item for the runtime's life (`===` and Sets hold across frames). Reads and sets go to
  the store as done: names, `type`, the `is*` flags, `children`, `parent`, `traverse`,
  `getObjectByName`, `position`/`scale`/`quaternion` parts, colours (`setRGB`), a material's
  numbers, `scene.background`.
- `rotation` is three's Euler, which the store now keeps beside the quaternion
  (`Item::rotation`, `set_rotation`): Transform 3D, the splat flip and the particle emitter set
  it as three does, a clone takes it from the quaternion (`copy`'s `onChange`), and a loaded
  description keeps it while the quaternion is the one it went with.
- A script's canvas texture (`new seed.constructor(canvas)`) stays a 2D texture on wires; put
  into the store it's a three `Texture` item, the canvas's node's, given its settings and
  version at each upload (canvas.js reports them).
- glTF materials have their names now (and a line material copied from one keeps it), and the
  recorders describe a material's name when set; the model nodes' and 14 model flows'
  recordings were redone and replay exactly.
- The street model never loads under the recorder (its embedded pictures never decode there),
  so the flows only check the background; a Function story on a street scene
  (`grid3d.ts` `street3d`) checks the walk. Sabotage of a texture's settings, the texture
  mapping and the Euler from a quaternion is caught; the stored Euler against one recomputed
  is 3 ulps, inside Function's math tolerance.

**Report to him:** the bridge's gaps: three's methods beyond `traverse`, `getObjectByName`,
`set` and `setRGB` aren't there; `userData` read is a copy; `scene.background` read back isn't
`===` the script's texture; calls drawn after a canvas's last upload aren't in the described
image; `Math.sin(9.9)` is an ulp from V8's (libm), which a nearly cancelling sum can make dozens.
The native hosts aren't built (a bundled FFmpeg; a real recorder, PNG encode
and output-surface capture); no folder picker natively; no keep-alive source for a take with no
sound; a non-audio value wired to Audio records the master; PNG frames skipped while one encodes
aren't reachable in the fake; a deleted node's take lands only when another Record Video runs; a
file name's 120-unit cut drops a half surrogate pair where the page keeps it; FFmpeg Convert with
an `Object.prototype` name for a preset differs.

## 2026-12-23 (later): Speech Recognition and MediaPipe Gesture, Object and Segmentation native (branch `rust-rework`)

**State.** 387 of 408 node types native, 108 of 111 shipped flows replay exactly (Sing It Back is
new, 4800 of 4800 outputs). The three left: Merry Main Street and Cookie Clash wait on the Function
node's three.js scene (`native/flows-waiting.json`); the media flow needs Record Video, FFmpeg
Convert and FFmpeg Probe together. 21 nodes left: the FFmpeg and media family (10), five model
nodes (SAM, Segment Everything, Stem Split, Audio to MIDI, Text to Image), the emulator, Location,
Screen Capture, Device Motion, Agent, Texture Display.

**Speech Recognition** (`latch_nodes_pure::ai::stt`), on the shared AI module:
- AudioBufferService grew what the node uses (`ai/audio_buffer.rs`): the level VAD with the room's
  noise floor, the full buffer, `clearBuffer`, `restartUtterance`, and the tap with its carried
  resampler. A frame's chunks are heard when the node pumps the capture, at the frame's
  `Date.now()`, *before* the frame's settings: `onaudioprocess` runs before the node, so a changed
  threshold applies from the next chunk (the one replay difference, fixed).
- Voice mode is `voice.ts` on `@hackbuild/listen`'s VadMachine and energy source, ported to Rust
  (`ai/listen.rs`, the package has no Rust crate). Silero is a host call (`Net::ai_vad_probs`,
  `ai_vad_release`); its failure falls back to the level, as the page's does.
- Transcription is `Net::ai_transcribe`, answered through `ai_infer_answer`.
- Its states and voices keep the order they were made in (IndexMap), so Stop lets them go as the
  page's Maps do: every capture disconnected, then each voice's Silero state freed.
- Fakes: fakeAi's `transcribe` (an inference logged with the audio's count and hash), `vadProbs`
  (Silero as 4 × each 512 frame's RMS, logged per stream, `vadFail`), `releaseVad`; fakeAudio and
  the harness have a `talk:<hz>@<from>-<to>,…` source (a saw in those spans, quiet between).
- Five stories (VAD, Manual, Continuous, Voice, and a steady sound held until the floor creeps past
  it): 1165 frames exact. Sabotage of the tap's carry, the floor's creep, the too-long cut and the
  Silero fallback is each caught; the creep needed the fifth story.

**MediaPipe Gesture, Object, Segmentation**, on the pattern Hand set (the model loads in the frame
that first looks; `Net::mp_recognize_gestures`, `mp_detect_objects`, `mp_segment`):
- The fake's gesture recognizer names the hands' shapes as MediaPipe's canned gestures (a pinch is
  `None`) with a drawn score; the object detector finds each body (`person`) and what the first
  three hold, in the video's pixels, the surest first; the segmenter's mask is a handle
  (`mp-mask#<n>`) whose look logs the silhouettes' size and hash, which the harness makes the same.
- 345, 477 and 315 frames exact on the first replay.

**Fixes found by the full gates** (before pushing the last batch):
- The fake canvas test still expected every JPEG refused; it now checks the AI Endpoint's quality
  is named and others refused.
- The grid recorder ran Live2D on the real runtime, which can't load Cubism Core under vitest, so
  each grid case read a clock the native node never reads. The grid has net.test.ts's Live2D mocks
  now; Live2D's own unit tests mock its runtime, files and asset library (`faked_tests`).

**Report to him:** the MediaPipe time-reset branch (a frame's time going back closes the task) is
unreachable in stories, for every vision task; Speech Recognition's `text.trim is not a function`
(a non-string transcription in Continuous mode) is mirrored but unrecorded.

## 2026-12-23: VLA, Image Captioning and pictures to an AI Endpoint native (branch `rust-rework`)

**State.** 383 of 408 node types native, 107 of 111 shipped flows replay exactly (Narrated Camera
is new, 4800 of 4800 outputs). Next by flows: Speech Recognition (completes Sing It Back), FFmpeg
Probe; Record Video and FFmpeg Convert complete none alone.

**The endpoint picture path.** `askEndpoint` and the LLM's Image input send the picture as a JPEG
(`imageDataUrl`: the read drawn at most 1024 px on its longer side, `toDataURL('image/jpeg', 0.85)`)
to the connection's `ask`. Natively:
- `AiEndpoint::ask(image_url, question, opts)` is a reply numbered with the chats, read through
  `Net::chat` and aborted through `Net::chat_abort`, as a stream is.
- `Gfx::canvas_jpeg_url` makes the URL: the replay names the read
  (`data:image/jpeg;base64,canvas-read-<n>`); the live renderer encodes it with `jpeg-encoder`
  (`latch_canvas::jpeg`).
- On the live host, `latch_net::chat::host::ask` is the adapter's `ask` in Rust (one non-streamed
  OpenAI-style POST on a thread, the answer trimmed, the key scrubbed from errors), unit-tested
  against a scripted server. With no chat host, an ask fails as a stream does.
- `latch_nodes_pure::ai::infer` grew `Via::Ask` (and `Via::Failed`, for "Couldn't read the image"):
  asks are aborted on Stop and delete, and time out after 120 s on the time since Play. The page's
  `setTimeout` reads no logged clock, so the timeout can't read `performance.now()` either. It is
  unreachable in stories.
- The LLM's `NO_IMAGE_ENCODER` refusal is gone. An ask is one answer: `ChatRuns` keeps it Loading
  until its end, then Done with the whole text, as `startChat` does with a promise.

**Fakes.**
- The fake connection's `ask` is a scripted reply (`chatText`, `chatEnd`, `chatFail`); its abort
  logs `chatAbort`.
- The fake canvas's `toDataURL('image/jpeg', 0.85)` names its read; any other quality is
  unrecorded.
- A read's `FakeImageData` is now an `instanceof ImageData` while the fake canvas is installed, as
  Chrome's is. Before this, `convertToImageData` refused the read a second time ("Couldn't read the
  image"). Re-recording every image and AI node after the change replays exactly; only the clock
  values moved.

**Checks.** VLA 890 frames, Image Captioning 472, and the LLM's new picture story (1766) are all
exact. Sabotage was caught: no abort on Stop fails VLA by 1 frame; a 2048 px cap fails captioning
by 1 frame.

---

## 2026-12-23: Sentiment, Text Generate and four more one-shot models native (branch `rust-rework`)

**State.** 381 of 408 node types native, 106 of 111 shipped flows replay exactly (LLM Poem is new).
Next by flows: VLA, Speech Recognition (with Sentiment it completes Sing It Back), FFmpeg Probe.
Feature Extraction, Text Transform, Image Classification and Object Detection (the one-shot one)
came along on the same run (no flow uses them alone). Image Captioning and VLA wait on their AI
Endpoint path: `askEndpoint` sends a JPEG (`toDataURL('image/jpeg')`, which the recorders' canvas
doesn't model yet) to the endpoint's `ask`, which the fake connection doesn't have.

`runModelInference` (registry/ai/shared.ts) is native (`latch-nodes-pure/src/ai/infer.rs`) on the
shared AI module: the model gate (asked for, never loaded), Loading while a run is out, the
answer or error kept, Done pulsing once, the trigger queued while busy. A run is one host call,
`Net::ai_infer(task, model, method, args)` with `ai_infer_answer`, the worker's own message shape,
so the other one-shot models need only their node. A picture goes as `{image, width, height}`
(its texture, or the read of a video), logged by the texture as the fake logs it; Object Detection
runs on the existing `ai_detect` (`Via::Detect`), the shared run polling the call it went out on.
`Net::ai_model_progress` gives the Progress output (0 in the recorders, whose fake has none).
FakeAi answers `analyzeSentiment` and `generateText` with a story's `aiAnswer` or `aiInferFail`
(no noise answer: a story that asks without one is wrong). Sabotaging Done's read-once fails 34
frames. The wired-number prompt's `prompt.trim is not a function` is reproduced.

---

## 2026-12-23: Live2D's node logic native (branch `rust-rework`)

**State.** 375 of 408 node types native, 105 of 111 shipped flows replay exactly: the three Live2D
gallery flows are new. Next by flows: VLA, Text Generation, FFmpeg Probe, Sentiment (+1 each).
The Live2D renderer itself is not native yet (below).

**Where the line is.** As Depth and YOLO fake the AI service, the recorders fake the Live2D view at
the `./runtime` module (`tests/helpers/fakeLive2D.ts`): a view made (or failing), a model set up
from the files the node found (logged with its `.model3.json`'s hash, answered as the story says,
landing as the next frame starts), and what the node asks of it each frame (the parameter values,
mouth, look, blink, breath, idle, zoom, position; expressions; motions, which answer whether their
file loaded). Everything on the node's side is ported (`latch-net/src/live2d/`): finding the files
(a URL beside its `.model3.json`, a zip by URL, the library's zips, a zip read as fflate's
`unzipSync` with the node's limits and the shallowest `.model3.json`, ties in the locale's order),
`drive.ts` (the head, face and Natori's arms with the raised-hand hysteresis, Params, expression and
motion names), the easing, the size and view lifetime, Stop, and the status. Host calls:
`Net::live2d_view`, `live2d_load`/`live2d_loaded`/`live2d_use`, `live2d_play`, `live2d_expression`,
`live2d_frame`, `live2d_unload`, `live2d_dispose`; the node's canvas is its own (`canvas_new`),
published after each frame. Seven stories (125 frames) replay exactly; sabotaging the arm
hysteresis, the arm parts' not easing, the shallowest model or the view-failure retry each fails
them.

**What's still to do for Live2D:** the renderer behind those calls, drawing into the node's canvas:
Ayagami (moc3 + drawing) plus our own motion, expression, pose and physics players, checked against
the browser's Framework separately (its parameter values a frame, then Chrome's pixels). The three
gallery flows only reach "Loading…" in the recorder (Natori's GitHub URL never answers there), so
they check the load's start, not a drawn model.

**Small things found.** A library load Stop interrupts still fetches its file once the library
answers (the app's promise runs on and only then sees it's stale); natively the asks are kept in
the shared module so a node rebuilt on Play still makes that fetch. `gen` is reserved in edition
2024 (renamed `load_no`). Inflate errors from a corrupt deflate stream are reported as
"unexpected EOF" natively, unchecked against fflate's other messages.

---

## 2026-12-23: YOLO and Detect Objects (Live) native; two recorder traps fixed (branch `rust-rework`)

**State.** 374 of 408 node types native, 102 of 111 shipped flows replay exactly: Inventory of a
Room, YOLO Live and Say What You See are new. Two flows wait (`native/flows-waiting.json`, Village).
Next by flows: Live2D +3, then VLA, Text Generation, FFmpeg Probe, Sentiment (+1 each).

**The port** (`latch-nodes-pure/src/ai/detect.rs`, `runLiveDetection` in registry/ai/shared.ts):
the picture read back every frame and put on the node's canvas, the last boxes over it (eased for
150 ms from the nearest box of their label), the HUD, and a detection asked when due (interval or
a held trigger, the live cadence) that lands between frames. YOLO reports its download's progress;
Detect Objects (Live) asks for its catalog model while it isn't loaded. A texture with nothing
drawn over it from the first frame (boxes and labels off, as in YOLO Live) is passed on as it is,
as the recorder's canvas holds it. Depth's module became the shared `AiModule` (one landing a
frame), with the detectors' part beside it. Host calls: `Net::ai_detect` (`DetectAsk`),
`ai_detect_answer`, `ai_detect_progress`. The COCO labels and palette come from the app
(`native/defs/detection.json`, written by nativeDefs.test.ts).

**Canvas.** New ops `RoundRect`, `SetLineDash` and `PutTexture` (a readback put back, logged by its
texture), parsed from code nodes' logs too. The raster now strokes with the context's caps, joins
and dashes (tiny-skia's `Path::stroke` ignores a dash; dashed first).

**Fakes.** FakeAi answers `detectYolo` and `detectObjects` with noise boxes (`fakeDetections`, made
the same way natively), a story's boxes (`aiDetections`), its failure (`aiDetectFail`) or download
progress (`aiProgress`). fakeCanvas logs `setLineDash`, and a canvas painted after a readback was
put on it no longer still holds that texture (it did, so a detector's canvas would have uploaded
as the camera). The flows recorder now has the AI fake too (its answers land as the next frame
starts, as natively).

**Two recorder traps, both fixed:**
- Since the Depth commit, `fakeCanvas` imported `bytesHash` from `fakeGfx`. The setup file loads
  fakeCanvas (through the vector recorder) before a test file registers its mocks, so fakeGfx and
  the pointer module it imports were the app's own for the run: every story render read a mouse
  of zeros. Only Corner Pin and Mesh Warp record a mouse; their native replay (correctly) failed
  in the gates' re-record. The hashes live in `tests/helpers/hashes.ts` now, importing nothing;
  both re-record as before.
- The flows recorder never Plays a flow, so a flow's Stop left the AI and OpenCV modules' disposed
  marks on node ids the next flow reuses (`sn-2`): its detector dropped every answer. Each flow now
  ends with every lifecycle's `onStart` (only those two modules have one), as a fresh page would.

**Gaps (no story or flow reaches them):** a detector whose texture was passed on (nothing drawn)
and is then drawn over makes its canvas's texture, where the recorder's goes on uploading into the
passed-on one (which then names nothing); a canvas texture that later shows the picture alone is
uploaded natively where the recorder skips it. A `<video>` source puts its read pixels (natively
the read's bytes), unchecked against the recorder's. Non-string labels colour as the empty label;
a model answering string corners would concatenate in the app's easing.

## 2026-12-23: a camera's texture holds its `<video>` in the recorders too; Depth Show and Photo Booth native (branch `rust-rework`)

**State.** 372 of 408 node types native, 99 of 111 shipped flows replay exactly. Two flows wait
(`native/flows-waiting.json`), both on the Function node's three.js scene (Village).

**What was wrong.** The recorders' camera texture (fakeGfx `uploadVideo`) held a `{width, height}`
as its `image`; the app's holds the `<video>` (`createTexture`/`updateTexture` set
`texture.image = video`). Native had been ported to the fake, so wherever the app asks whether a
texture is video-backed, native answered as the fake did:
- `resolveEffectSource` (every effect, image FX, LUT, Feedback, Frame Delay, Pixel Sort, Probe,
  Corner Pin, Mesh Warp, the Shader node's samplers and iChannels): the app draws a camera's
  `<video>` on a canvas per key (`effectVideoState`, unnamed `createTexture(canvas)`) and samples
  that, because a video-backed texture samples black in its offscreen renderer. Natively:
  `latch_core::gfx::effect_source` (the renderer keeps the per-key canvases, `EffectCanvases`;
  Stop and the visual GC free them).
- `convertToThreeTexture` (Material 3D, Heightfield 3D, Depth to 3D): a camera's texture becomes
  the slot's `VideoTexture` of the video (linear, sRGB, uploaded only when the video changes),
  where natively every texture had become a `CanvasTexture`. `three3d::map_texture` now takes the
  video; the GPU host samples the camera's own texture for it (`cameraTexture`, never described).
- Gfx gained `texture_video` (the `<video>` a camera texture holds); `Targets` records it.

Re-recording the 26 webcam flows changed only 4 (flows record outputs, not draw calls): Depth
Mirror and Ghost Presence (an effect passing its source on now passes `texture#/canvas1`), and two
whose only change was fresh `Math.random` draws. All four, Depth Show and Depth Photo Booth replay
with nothing differing (3D within the flows' tolerance). The node replay is all exact. A GPU test
(`an_effect_samples_a_camera_through_its_canvas`) checks the canvas shows the newest frame.

**Also.** `LATCH_FLOWS_ONLY=a,b` replays just those flows (40 s instead of ~10 min). A fakeCanvas
test still expected an unnamed canvas texture to throw (changed with Depth); fixed. native/README
no longer copies the counts (they were 242 and 24); it says how to print them.

**Gaps left (no story reaches them; same picture either way):** overlays (`drawableOf`) and the
Thermal Printer (`drawInput`, `isLiveSource`) still read a camera's texture back natively where the
app draws or sizes its `<video>` (the printer's scratch canvas is the print's size for a video in
the app; it re-reads a video ~10 times a second, not at each upload). Story camera textures (the
`texture` event's `'video'` kind, only Texture to Data uses one) still hold a size, not a
`<video>`. The 3D `VideoTexture` on the GPU isn't checked against Chrome pixels.

**Next:** YOLO (+3 flows), then Live2D (+3). (YOLO: done, above.)

## 2026-12-21/22: Depth Estimation, the tongue, and a look at how the work is run (branch `rust-rework`)

**State.** 372 of 408 node types native, 97 of 111 shipped flows replay exactly (600 frames each).
Pushed through c6b082bb (full gates green). Local, not pushed: a74380c3 Port Depth Estimation
(needs the gates). Details of the tongue and Depth ports are in the entry below.

**GitHub Actions minutes.** The 3000 included minutes were not LATCH's: lumencanvas/latch is
public, and standard runners on public repos aren't counted. The only private repo running Actions
this month is virgilvox/hopper (not touched here): ~2814 job-minutes since 2026-12-01, ci ~2330 of
them (108 runs). The token can't read billing (no `user` scope); he should confirm in Settings →
Billing → Usage. LATCH's CI is still wasteful: every push to draft PR #33 runs all 9 jobs (~170
runs in 11 days, ~1 h each, 3 Electron builds on mac/Windows that native work never touches).
Proposed, not done (his call): path filters, and skip the Electron builds on rust-rework.

**How the work runs, and what changes** (he said the work felt slow; the review found it was):
- Gates in a second worktree at the commit checked, so building goes on while they run (the
  hour-long gates locked the tree; ~25 min went to sleeps this session).
- Full gates once before a push; between, the touched crates' clippy and tests and the changed
  recordings and flows only (add a filter so one flow replays in seconds; all flows take ~10 min).
- `cargo clean` before a push and at session end, or when free disk is under ~40 GB (25 GB free
  now), instead of after every commit: every clean forced a full rebuild (~16 GB). Asked him.
- A notes file on how the recorders and replay fit (service fakes, frame order: stop → apply →
  node run, landings, clock readings) so a port starts there, not from greps.
- Sabotage only branches the stories reach; read the harness first (Stop is followed by Play's
  start hooks at once, so nothing lands between them).

**Honest limits.** "Ported" for the model nodes (Depth, Pose, Face, Hand, Audio Classifier) means
the logic matches the TypeScript on the fakes; no native host runs a model yet (Depth says Model
not loaded; MediaPipe needs the live libmediapipe host). The fakes can be wrong (the camera
texture below). The native core isn't used by the app yet. Counts are copied into README, HANDOFF,
kickoff and memory and drift (native/README.md still says 242 nodes and 24 flows): make them come
from coverage.json.

**What LATCH can do now that it couldn't:** the `latch` CLI runs flows with no browser (`check`,
`run`, simulated or wall clock, `--seed`), on real OSC/MQTT/WebSocket/CLASP/HTTP, MIDI, serial,
Stream Deck, BLE, gamepads, cameras and the system voice (macOS), GPU visuals in a window, full
screen or PNGs, 3D on three.c/WebGPU, bellows audio natively, Rapier physics; CI builds a Pi arm64
binary. App bugs found by the parity work went to main as fix PRs.

**Remaining.** 36 nodes: in-page models (16), FFmpeg/media (9), Emulator, Live2D, Location, Screen
Capture, Agent, Device Motion, Texture Display. 14 flows: 10 on nodes (YOLO 3, Live2D 3, VLA,
text generation, FFmpeg probe, sentiment), 2 on the Function node's three.js scene, 2 (Depth Show,
Photo Booth) on the fake camera texture holding its `<video>`. Then live model hosts (ONNX Runtime,
libmediapipe), Windows/Linux cameras and voice, the desktop app using the core, the stale docs.

**Next:** the fake camera texture's `<video>` (+2 flows; re-record what reads a camera texture's
image), then YOLO (+3).

## 2026-12-20 (night): MediaPipe built from source; its audio, pose, face and hand tasks natively; the Function node's OffscreenCanvas (branch `rust-rework`)

372 of 408 nodes native (mediapipe-audio, -pose, -face, -hand, depth-estimation); 97 of 111 flows replay natively,
new: voice-costume, clap-on-clap-off, whistle-lift, quiet-when-we-talk, what-the-room-hears,
skeleton-hud, bubble-garden, snow-angels, face-glitch, hand-tracking, mirror-me, air-harp,
face-choir, mouth-voice, hand-3d, mouth-voice-calibrated, depth-mirror, depth-relief-print. Four flows have every node ported but wait, in
`native/flows-waiting.json` (the flows recorder skips them, the coverage report lists them apart):
merry-main-street and cookie-clash, whose Village node walks and changes the street's three.js
scene, which QuickJS only gets as data.

- **libmediapipe from source** (`.github/workflows/libmediapipe.yml`): 1.3.0's C API by Bazel for
  macOS arm64 (deployment target 12.0), Linux x86_64 and arm64, all green in run 50709251050.
  OpenCV 4.10.0 is built by us first (static; only the modules MediaPipe links; codecs, GUI, IPP,
  Carotene, Eigen, LAPACK off), since rules_foreign_cc's OpenCV failed in `wrapped_clang` on macOS
  and the Linux static linkopts named libraries that aren't there. The macOS build is `minos 12.0`,
  links only system libraries, loads here (12.7.4) and exports every task's C API (all 11 vision
  tasks, the audio classifier and embedder). `native/fetch-runtime.sh` fetches the host's build
  into `native/runtime/libmediapipe/<platform>/`, with the run and each library's SHA-256 pinned;
  the artifacts last until 2027-03-21, so a release asset would be the durable home (his call).
  The PyPI wheel's prebuilt (macOS 15 only) is gone from `native/runtime/`.
- **The recorders' MediaPipe** (`tests/helpers/fakeMediaPipe.ts`): the service's shape (awaits,
  `isLoading`, a caller during a load answered with nothing, `checkTimestampReset`, `setOptions`
  for the number of poses). The audio classifier is YAMNet in stand-in (xorshift32 from the
  samples' FNV-1a). The landmarkers find a story's bodies (`mpBodies`): standing BlazePose figures
  swaying with the camera's clock; the first body's face (a jittered lattice of 478 points, 52
  blendshapes moving with the clock, a head matrix from a quaternion, so no trig and native makes
  the same bits); the first two hands, each shaped as a gesture that changes every 1.5 s. Every
  answer is logged (`mpClassifyAudio`, `mpDetectPose`, `mpDetectFace`, `mpDetectHands`, `mpLoad`,
  `mpClose`, `mpSetOptions`); `tests/common/mediapipe.rs` works the same answers out natively. The
  recorder refuses a frame time going back, so no story reaches a task's reset; `MpTimestamps`
  has a unit test for it.
- **Camera clock**: a camera `<video>`'s `currentTime` is now its newest frame's (30 a second on
  the frame's time, or a story's `camFps`), so Pose's wait for a new frame is checked.
- **Audio Classifier**: 456 of 456 frames exact; its five flows exact (what-the-room-hears within
  tolerance downstream).
- **Pose** (`latch-nodes-pure/src/ai/mediapipe_pose.rs`, `people.rs`): 538 of 538 frames exact;
  5 of 5 sabotages caught, two after a story for held ids and a lowered Max People. No story
  reaches the cost branch (a look over 33 ms: recorded `performance.now()` is real time). The AI
  module now keeps the rest of `nodeCache`. `faked_tests` now leaves out every recording but the
  recorders' (tests/unit/registry/mediapipe-nodes.test.ts mocks the service too, which failed the
  first gates run).
- **Face Mesh and Hand Tracking** (`mediapipe_face.rs`, `mediapipe_hand.rs`): 377 and 494 frames
  exact; 3 of 3 sabotages caught (a fractional Hand index, and each node keeping what it found when
  nobody is there). Face's angles go through `asin`/`atan2`, so it allows 4 ulps; none were needed.
- **The Function node's `OffscreenCanvas`**: in the recorders, `tests/helpers/fakeCanvas.ts` gives
  node code an `OffscreenCanvas` on its logging context, which gained the scripts' calls
  (`translate`, `rotate`, curves, `ellipse`, `roundRect`, `strokeText`, gradients, `lineCap` and
  `lineJoin`, drawing one canvas into another). A script's canvas is `offscreen#<k>` (k counting the
  case's, on across Stop), its texture `texture#offscreen<k>/canvas1`, uploaded (`gfxCanvas`) when
  `needsUpdate` is set and three's unnamed `Texture` until then; a canvas drawn into another logs
  what was done to it first (`gfxCanvasDrawn`), and a gradient is `gradient#<n>`. Natively,
  `latch-code/src/canvas.js` gives QuickJS the same classes over the host's canvases
  (`canvas.rs`): a call that is one of `latch_core::canvas::Op`'s typed ones exactly is handed over
  as one, the rest as logged (`Op::Raw`), which latch-canvas doesn't draw yet; `lineCap` and
  `lineJoin` are props it keeps but doesn't stroke with yet. Gfx gained `canvas_new_sized` and
  `canvas_drawn`. 8 of 8 story frames exact, 2 of 2 sabotages caught (the numbering across Stop,
  an empty `gfxCanvasDrawn`). The fake's arguments-required message said "only 2 present" for one
  argument; fixed before recording.
- **Mouth Voice's tongue** (Read Tongue From Video, and Mouth Calibrate's Record Tongue): the open
  mouth drawn from the video onto the module's 40 × 24 probe canvas, read back, and its pink
  pixels inside the inner lips counted with a `Path2D` and `isPointInPath`. Both are new in the
  recorders' canvas (`FakePath2D`, `pathContains`) and native (`latch-core/src/path2d.rs`): Skia's
  `SkPath::contains` on float points, which Chrome 150 answered the same on 677 610 points
  (random polygons at pixel centres; integer polygons at half steps, on vertices and edges, the
  tangent test run 35 480 times); both sides' tests check Chrome's hashes. The one difference
  measured: a vertex at the float range's end, which the fake refuses. A story's `<video>` now
  logs its size as made (`videoMade`), which `Net::video_size` answers natively (the live host from
  its camera's newest frame). The probe is a module's canvas kept for the session
  (`Gfx::canvas_module`); the replay logs its sizing only in a recording file's first case that
  makes it, as a module-level canvas outlives a case there. `Op::DrawImageCrop` is the 9-argument
  `drawImage`; latch-canvas rasters it as the HTML standard clips it, not yet against Chrome's
  pixels. 73 of 73 Mouth Voice frames and 1135 of 1135 Calibrate frames exact; 3 of 3 sabotages
  caught (the pixel centres, the tongue's lift on the voice, the probe's sizing once a file).
- **Depth Estimation** (`latch-nodes-pure/src/ai/depth.rs`): the AI service is a host call now
  (`Net::ai_model`, `ai_model_need`, `ai_estimate_depth`, `ai_depth_answer`, `ai_frame_start`,
  `ai_perf_between_frames`). The recorders' fake (tests/helpers/fakeAi.ts) has no model loaded
  unless a story says (`aiModel`), answers the luma of noise read for the texture, lands answers a
  frame on (or `aiLandFrames`), and logs the clock read as they land (`aiLanded` + `perfNow`),
  since the node times each estimate in its continuation, outside any recording. Continuations run
  at the start of the next Depth node's run (after a recording's landings, which follow its Stop,
  as in the browser). The map is drawn with `Op::PutImageData` (the fake logs its size and hash),
  on an unnamed canvas texture (`/canvas<n>`). 412 of 412 frames exact; 3 of 4 sabotages caught,
  and the fourth (an answer dropped between Stop and Play) can't happen in the harness, which plays
  straight after Stop. The replay now runs the start hooks after a story's Stop, as `stopNodes`
  does. No native host has a depth model yet (onnx + Depth Anything, per the packaging decision).
  Depth Show and Photo Booth wait: the fake camera texture's `image` isn't its `<video>`, so Depth
  to 3D's `convertToThreeTexture` passes it on in the recording where the app re-sources it.
- **Gradients in the recorders**: since the fake canvas draws gradients (for the scripts), Points'
  and Particles' sprites record as the canvas they are, a radial gradient filled on 64 × 64,
  where they had the fallback; native describes them so (`Three::radial_sprite`), numbering
  gradients by creation through the case as the fake does (`Three::gradients`). A Function
  script's gradients count separately natively (latch-code), so a flow with both would differ.
- **Gates**: fakeCanvas.test.ts still expected `lineCap` refused (fixed). grid.test.ts failed as a
  file in the full run, after its tests and writes (alone it passes); the gates now keep the whole
  vitest log.
- **CI**: the DMX test keeps a plain handle on its pseudo-terminal on Linux, fixing the second
  "Stop sends a blackout last" failure; CI passed on 15ec7737.
- **Main, PR #38** (his merge): MediaPipe's models pinned by SHA-256 at numbered paths (the
  `/latest/` URLs had no hash), the YAMNet label typo `a]capella`, and the Audio Classifier's
  result landing after Stop.

**Next:** the fake camera texture's `<video>` (+2 flows), then the ports that complete the most flows:
depth-estimation +4 and object-detection-yolo +3 on ort, live2d +3 on Ayagami. The live MediaPipe
host: bindings to the C API (`MpBaseOptions` is long and version-specific, so check the Rust
layouts against the headers with a C program printing `sizeof`/`offsetof`), loading from
`native/runtime/`. The Function node's three.js objects over latch-three for Village (+2). The
raster of `Op::Raw` (transforms, curves, ellipses, round rects, gradients, stroked text, canvas
into canvas, caps and joins) against a Chrome pixel table.

## 2026-12-20 (late): his calls on the last 41, the routes chosen, MediaPipe first (branch `rust-rework`)

**His calls (this session, his words in memory `packaging-decision`):** the desktop app bundles
everything (FFmpeg, models, emulator cores); the web build fetches on first use; nothing stays
browser only; one-maintainer open-source projects are fine ("if it works it works"); licences
aren't his concern but prefer open source and check each works; **the app stays non-commercial**,
so non-commercial cores may ship.

**Research** (`docs/agents/reports/`, notes in `research_notes/`): *Native routes for browser only
nodes* (every node has a native route) and *Better libraries for native blockers* (29 blockers
re-checked: 4 removed, 18 shrunk, 7 unchanged). Live2D needs no Cubism SDK (Ayagami); Mocari is out
(its author decompiled Cubism Core).

**Routes chosen** (each in `native/unported.json`):
- MediaPipe (7 nodes, gating 27 of the 32 flows left): its official C API at the browser's own
  release, 1.3.0 (PyPI's `mediapipe` wheels carry `libmediapipe`, macOS 11+ arm64 and Linux
  aarch64), loaded at run time. Build it from source in CI before shipping (the prebuilt one
  reportedly logs usage; unverified).
- transformers.js models: `ort` on the same ONNX files; basic-pitch-rs, stem-splitter-core, rten
  and usls as sources. Text to Image stays Janus for parity until its loop proves impractical
  (then stable-diffusion.cpp).
- Emulator: a libretro frontend, one helper process per core, EmulatorJS's own pinned cores.
- Live2D: Ayagami plus our own motion/expression/pose player from CubismSpecs.
- FFmpeg: LGPL build (vcpkg on macOS); AVPlayer playback; platform encoders; VP8/VP9 over CLASP.

**How a model node is checked** (MediaPipe's vision tasks need WebGL, so the recorder can't run
them as it runs opencv.js): (1) the node's own logic replays exactly against the model answers a
recorder fake gave (`mp*` calls, as `cv*` are); (2) the native model is checked against the
browser's within a tolerance, on fixture inputs, by a Chrome harness (as `tests/pixels/` checks
3D).

**Audit:**
- This Mac is an M1 on **macOS 12.7**: ScreenCaptureKit's picker and AirPods motion (14+) and
  Vision Pro remote rendering (26) can be built here but not run.
- **App bug for main** (a fix branch, his merge): MediaPipe's models load from `/latest/` URLs
  with no hash, while its WASM is pinned by SHA-256 (`runtimePins.ts`). An upstream model update
  changes the app silently; bundled copies need fixed versions anyway.
- Scratchpad cleared of old checks (60 → 20 MB); no build output left.

## 2026-12-20: avatars natively: Avatar, Alive, Motion, Reach, Look At, Lip Sync (branch `rust-rework`)

367 of 408 nodes native (avatar, avatar-presence, avatar-motion, reach, lip-sync, speech-actions,
avatar-pose, avatar-face, xr-input, text-to-speech; look-at gained its avatar branch); 79 of 111 flows (all four avatar gallery
flows: reach-for-the-ball, boxy-waves, talking-head, talk-with-boxy; and vr-knock-over), plus test flows `native/flows/alive.latch`, `reach.latch`, `motion.latch`, `lip-sync.latch`,
`speech-actions.latch`, `avatar-pose.latch`, `avatar-face.latch`.

- **Avatar** (`latch-net/src/avatar/`): VRM 1.0 from the glTF loader (morph targets and skins now
  load natively), the humanoid map, expressions, wardrobe. `latch_core::three::vrm` keeps a copy of
  three's matrix cache (`Matrices`: updateMatrix, updateWorldMatrix, updateMatrixWorld exactly as
  r187), since three-vrm and the solvers read cached `matrixWorld`s that may be a frame stale.
- **His crates, not ports**: Alive runs `hackbuild-organic`, Reach and Look At `hackbuild-ik`, as
  git deps pinned to hackbuild-motion 2984981 (the source of the npm 0.1.4 wasm). Their dev profile
  has no debug-assertions and no overflow-checks (wasm wraps).
- **Recorder changes**: a run can record the engine's frame hooks (`hooks: true`, for the Avatar's
  per-frame update); the fake renderer now updates the scene's and a lone camera's world matrices
  as `WebGLRenderer.render` does (an avatar's next update reads them; native Render 3D does the same
  on the avatars' cache, after `update_avatars`).
- **Registry options**: `faked_tests(why)` leaves a node's own node.test.ts out of the replay when
  those tests fake its library (a mocked `@hackbuild/avatar`, a hand-made avatar); grid cases,
  stories and flows still replay. `changes_input(port)` marks a node that changes the object it is
  handed in place: a flow's drift allowance flows back up that wire, since the nodes before it
  output the same object.
- **Replay**: a frame recorded with no scripted network (the grid's) no longer has its native
  library asks compared.
- **Drift**: Alive is `Relative(1e-12)` (V8's `Math.cos` against libm's, kept by a breath).
- **Sabotage**: the rest stance's f32 rounding, the arms restore, Reach's weight, Look At's chain
  weights: each caught.
- **Motion**: BVH through `hackbuild-retarget` and `-rig` exactly as the wasm binding calls them
  (its arrays are all f64, so the crate gives the same motion); parsed files cached across Stop by a
  `Shared` (`MotionFiles`), as the module's cache. VMD, VRMA, FBX and glTF clips (an avatar's own)
  say they aren't loaded natively yet. The Avatar now registers its `source` (`vrm::Avatar.source`);
  `Release` can put positions back (the hips).
- **Lip Sync**: `@hackbuild/lipsync` is JavaScript, so ported (`avatar/lipsync.rs`: timeline, level
  follower, VRM mix; its Float32Arrays as f32). A bellows voice's own mouth isn't read natively (the
  probe's frames aren't; none reach the recorder either), so a voice is followed by its level, as in
  the recording. `Relative(1e-12)`, as Alive (V8's cos and pow against libm).
- **Recorder fixes**: the fake analyser gained `getByteFrequencyData` (a `byte` read: 0 in silence,
  else the seeded noise bytes) and a `context` with its `sampleRate`; Lip Sync threw every frame
  without them. Native `Net::audio_read_bytes`; the test host reads share one count per node.
- **CI**: Alive at `Exact` failed on Linux (27 outputs): `@hackbuild/presence` is plain JS and its
  `Math.pow` comes from the platform's libm, so Linux recordings differ from macOS in the last bit.
- **XR Input** reads as outside a session (all 0, nothing tracked): no XR runs natively yet. That
  finished VR Knock Over (exact, 14400 of 14400).
- **Speech Actions**: `@hackbuild/act` and `@hackbuild/structured`'s tag parser are JavaScript, so
  what the node uses is ported (`latch-nodes-pure/src/characters/act.rs`: bindActs,
  buildVocabulary, promptBlock, the director without an embedder, the tag parser). Offsets stay in
  UTF-16 units and the patterns run on `latch_value::regexp` (ECMAScript, as the text nodes), so
  emoji and odd brackets land where the browser puts them. `Date.now()` is read exactly where the
  library reads it (a replay counts readings). `Relative(1e-12)`: the mood fades by `Math.exp`.
  Its test flow drives Done from a Constant: a Trigger outputs nothing between presses, so Done
  reads as unwired and every new text is a whole reply (as in the app).
- **Text to Speech**: speaks through the host (`Net::speech_speak`, `speech_events` as the
  utterance's callbacks, `speech_cancel`). The recorder has no `speechSynthesis` and no native host
  has a voice in replay, so it says "not supported" as such a browser does; its state machine is
  covered by unit tests only. Kokoro reads as not agreed to (no native host loads it). A live host
  built with `speech` (latch-net, latch-cli) speaks with the macOS voice (`live_speech.rs`:
  AVSpeechSynthesizer on its own thread, no permission needed): start at the asking frame, end when
  it stops, Spoken estimated from the time as for Chrome's network voices. Checked by an ignored
  test that speaks a word at volume 0 (`--include-ignored`).
- **Character Chat**: a library card (`sample:…`) took a frame per await natively; an answered
  fetch now follows the asset lookup at once. That was all Talk With Boxy needed.
- **Body → Avatar, Face → Avatar**: the app's own solvers (`avatar-pose/solve.ts`, `avatar-face/logic.ts`)
  on three's maths (`latch-net/src/avatar/pose.rs`, `face.rs`); rig's ARKit table copied. Their
  node tests drive a hand-made skeleton (faked); test flows drive Boxy from constant landmarks and
  blendshapes, exact. Mirror Me still needs MediaPipe for its inputs.
- **Left (41)**: by flows, mediapipe-audio (6 flows alone), depth-estimation (3), mediapipe-face (3),
  live2d, mediapipe-hand, mediapipe-pose, text-generation each 1 alone; all wait on his model and
  runtime calls (`RUST_LAST_62_2026-12-19.md`). device-motion is web only (no desktop source, no
  flow).
- **Coverage list**: `native/unported.json` gives each of the 41 what it waits on (models 24,
  FFmpeg 10, the emulator, Live2D, two permission prompts) or that BROWSER_ONLY_2026-12-16.md
  proposes it browser only (Agent, Device Motion, Texture Display; his call); `tests/unit/vectors/unported.test.ts` fails if a node is in neither
  list or both.
- **His calls (2026-12-20)**: the desktop app bundles everything (FFmpeg, models, cores); the web
  build fetches on first use; nothing stays browser only without researched proof. The research is
  `docs/agents/reports/Native routes for browser only nodes.md` (notes beside it in
  `research_notes/`): every node has a native route; what can't be bundled is Cisco's OpenH264,
  the non-commercial emulator cores, and maybe some model weights. Live2D needs no Cubism SDK:
  Ayagami (Rust, wgpu, MIT/Apache, from scratch) runs the models; we add motions, expressions
  and poses (the report's correction). Six questions for a lawyer or vendor
  are at its end.
- **Follow-up research** (`reports/Better libraries for native blockers.md`): 29 blockers re-checked,
  4 removed, 18 shrunk, 7 unchanged (H.264/AAC patents, Pi 5 encode, 3DO, hardware-rendered cores,
  Janus, Linux location). Bundleable cores for every EmulatorJS system but 3DO (mesen2, blastem,
  MAME, geolith); basic-pitch-rs, stem-splitter-core, rten and usls cut the ML glue; Live2D
  animation from Live2D's public CubismSpecs. Mocari is out (its author decompiled Cubism Core).
  Twelve decisions for him are at its end.
- **Next**: the report's build plan: signed `.app` packaging and a tolerance harness, then `ort`
  with the simple models, then a self-built libmediapipe.

## 2026-12-20: all nine OpenCV nodes natively, bit for bit (branch `rust-rework`)

357 of 408 nodes native; 74 of 111 flows (webcam-edges, duotone-poster, corner-constellations,
motion-ink, ghost-presence).

- **Not the `opencv` crate.** The plan said OpenCV 4.9 built static. Instead `native/crates/latch-cv`
  is a pure-Rust port of the 4.9.0 source the app's opencv.js was built from (Apache 2.0, as the
  crate says). That build has no SIMD and no threads, so only OpenCV's scalar templates run, and
  wasm has no FMA: each sum is ported in its order, with each float/double promotion. Emscripten's
  float functions are musl's, so `exp` and `atan2f` come from the `libm` crate (musl's port).
  `cvRound` is round-half-even.
- **What's ported**: colour conversion, Canny, box/Gaussian/median blur (8-bit and float),
  morphology, threshold and adaptive threshold, contours (findContours, drawContours), corners
  (cornerMinEigenVal, goodFeaturesToTrack, anti-aliased circles), Farneback optical flow (its
  pyramid, the float resize's area and bilinear paths, PolyExp, the box-blur update) with the
  worker's HSV picture, and MOG2.
- **Proof**: `tests/unit/vectors/opencv.test.ts` runs the real opencv.js (`tests/helpers/opencvWorker.ts`)
  and records the worker's every op (1979 cases: sizes down to 2 × 3, every param edge,
  sequences up to 180 frames for MOG2) plus the float kernels bit for bit (`_opencv/blur32.json`,
  `eigen32.json`, `farneback.json`, through the worker's new `evaluate`). `cargo test -p latch-cv`
  replays them all exactly. The nodes (`latch-gfx/src/opencv.rs`, one generic `Cv<Op>` over
  `runCvNode`) replay their stories exactly (`tests/helpers/cvStories.ts`: intervals, frame
  jumps, sizes past 1280, Stop then Play, a failed load).
- **The host's side**: `Net::cv_*` (status, load, process, answer, frame start, dispose). Answers
  land at the next frame as the worker's do; the result is the texture `texture#cv/<n>`.
- **Harness**: the node harness's Stop now runs start hooks too (Stop then Play); AI vectors were
  unchanged but for `dateNow`. Worker replies are `structuredClone`d (vm-realm objects).
- **Sabotage**, batched on the doubtful branches: large-kernel blur order (75 float cases), the
  corners tie-break and the AA last row, Farneback's area resize and float column sum, MOG2's
  weight slot after a swap, its shadow cutoff and its weakest-mode replacement are each caught.
  Two are equivalent by construction: Farneback's update stripes (the blur reads further back
  than a stripe rewrites), and MOG2's prune threshold against zero (a mode under the prior is
  pruned a frame later from the weakest slot, which a new mode takes either way).
- **Recorder trap**: the flows recorder never Plays a flow, so start hooks don't run between flows.
  The OpenCV executor's disposed guard (cleared only by its start hook) carried one flow's Stop
  into the next flow's nodes (same `sn-*` ids) and dropped every answer. Recording one flow at a
  time hides this; CI records all in one run. The recorder now clears it per flow. Any new
  module-level guard keyed by node id needs the same.
- **The OpenCV source** used was a sparse clone (core, imgproc, video) in the scratchpad, deleted
  after; `git clone --depth 1 --branch 4.9.0 --filter=blob:none --sparse` gets it again.

## 2026-12-19 (late night): Character Chat (branch `rust-rework`)

348 of 408 nodes native. No gallery flow uses Character Chat (a snippet does), so the flow count
stays 69 of 111; it was the last item on the plan that needs none of his calls.

- Cards: his `hackbuild-character` crate at the commit already pinned (5d9bb1f: the crate is
  unchanged since, and 0.1.5's wasm is built from it). `ops::upgrade(bytes)` is the app's
  `core.upgrade(core.read(bytes).card)`, its errors the same messages.
- The library's TypeScript parts (`fillMacros`, `activeLore`, the linear-time lore regex matcher)
  are ported in `latch-net/src/chat/lore.rs`, line for line: the Pike VM, its limits (1000 states,
  50000 steps) and what it refuses. Each character rule runs on `regress` on that one character, as
  the library runs it on V8's engine.
- The node (`chat/character.rs`) loads a card from a URL or a library file, keeps the
  conversation, and runs on the LLM engines. New: `WebLlm::interrupt` (the service's). As in LLM,
  the frame that starts a reply on this GPU reads the state the start returned: the WebGPU check
  comes back after the executor.
- Five net stories: Boxy end to end (lore, streaming, a Send mid-reply, Stop, Reset, a failure);
  every load failure, a library file, an endpoint not chosen; a V2 card with every prompt part and
  each kind of lorebook key (regex in slashes, `(a+)+$`, lookaround, selective, constant, disabled,
  case-sensitive, budget, scan depth), a V1 card and a PNG card; too long, sent again three times
  with half the history, then the last message alone, then said; this GPU, Chrome's model, the Send
  button, Stop then Play. 2723 frames, all exact. Sabotage, batched: the retry limit, the lore
  priority order and the selective check each fail a frame.
- Not native: Remember. With it on in a flow, the node says "Remember isn't available natively
  yet" and chats without memory. The card size check reads the whole body natively, so a card
  over 20 MB reports its full size where the app's stream stops at the chunk that crossed (the
  same message otherwise). On this GPU the app sends what fits the model's context; natively the
  reply fails on WebGPU before anything is sent, so that budget isn't computed.

## 2026-12-19 (night): 3D Model's textures (branch `rust-rework`)

- **3D Model loads a glTF's textures natively**, as three's ImageBitmapLoader does. Each picture
  is fetched (unlike FileLoader, with no method), or read from a `data:` URL or a buffer view.
  The host then decodes it between frames: `Net::bitmap_decode`, `Gfx::bitmap_pixels`, handle
  `bitmap#<n>`. Textures are made one per picture and sampler. Clones are made for a second UV set
  (`channel`) and for KHR_texture_transform (a turned one gets glTF's own `matrix`). A colour map's
  sRGB is set on what it's given, in three's assign order, so a texture used both ways is sRGB.
  The material gets `normalScale` and `aoMapIntensity`. A model waits for its pictures and is
  built in the frame the last lands.
- **The recorder**: `tests/helpers/fakeBitmaps.ts` is `createImageBitmap`. Picture blobs get
  their own unlogged URLs, which the fake `fetch` answers. Three asks for pictures in an order
  set by promise depth, which isn't visible. So the fake numbers a frame's decodes by their
  bytes, logged as events (`bitmapLoad`/`bitmapFail` with type and length) before the next frame.
  The replay sorts the node's asks the same way and checks them. Identical bytes keep the order
  native asked in (its approximation: `data:` before buffer views). Three new stories: a file
  with every texture path, a GLB, and a file whose buffer and pictures are beside it. 3D Model
  replays exactly (1694 frames).
- **Describer**: textures write `name`, `channel`, `userData` and `matrix` when set. three's plain
  `Texture` was added to `defaults.json`, and the PMREM texture's name `PMREM` came with the
  regeneration (Environment 3D and Day Goes By re-recorded).
- **Drawing**: sRGB maps are now read through an `Rgba8UnormSrgb` view. three.c decodes by
  format, so they had been drawn undecoded; no earlier case had a coloured sRGB map. Points
  moved 77.93 → 76.45‰ from this. Also added: `uv1` for a second UV set, the textures'
  rotation, centre and channel, and bitmaps kept until no drawn texture holds them. A turned
  glTF transform with an uneven scale is reported, not drawn. New pixel case `gltfMaps`:
  11.46 / 9.70‰.
- Gates caught one recorder slip: the inline `data:` answer for ImageBitmapLoader first applied
  to every `MODEL_NODES` story, so Bellows SoundFont's `data:` font fetch went unlogged. It's now
  its own flag (`inlinePictures`, 3D Model only), and bitmaps settle only when some are waiting.
- **Audit (textures)**: re-read the walk, the slots, the stages and the renderer against three's
  GLTFLoader. These are known, live-only or edge cases, not covered by the replay:
  - The live host decodes when asked and tells at the next pump. With two or more 3D Model nodes
    (one pump each per frame), a texture can land a frame early. There's no per-frame hook on
    `Net` to hold it.
  - Bitmaps a renderer never drew are kept (a model freed before any Render 3D saw it).
  - A `data:` picture with an empty MIME type: native's blob type is the Fetch standard's
    (`text/plain;charset=US-ASCII`), the fake's `""`, so such a recording would fail its type
    check (Chrome agrees with native).
  - Three finishes a mesh whose textures land later after the others. That changes only a unique
    name taken twice; native makes meshes in walk order.
  - The grid's stories have no textured files; the textured stories are net ones.
  Everything else (cache keys, sampler lookups, clones and versions, colour-space mutation order,
  `normalScale` flips, freeing textures with their model) matched three's source as written.
- Next: VRM needs morph targets and skinning in three.c, then three-vrm's MToon, spring bones and
  expressions: a long job. Character Chat comes first: his `character` crate reads cards, and
  macros and lorebook matching port from the library's TypeScript on `latch-value`'s regex.

## 2026-12-19 (evening): Look At, and the plan for the last 62 (branch `rust-rework`)

- **The plan for the last 62 nodes**: `plans/RUST_LAST_62_2026-12-19.md`, group by group:
  what each runs on in the app and what gives the same results natively. OpenCV through the
  `opencv` crate on 4.9.0 with the scalar paths; FFmpeg as a sidecar of the core's release;
  the emulator on EmulatorJS's own libretro cores, native (they're C, not Rust); his Rust
  crates (ik, rig, retarget, organic, character) linked as biosignal is. His calls listed there.
- **Look At** (347 of 408): any object turned toward a point or another object, as the app turns
  a model or a light; an avatar's head waits for the Avatar node. poseLayer.ts is `three::pose`
  in `Three` (records per bone, a layer per node, released on gc and Stop), its frame moved on by
  `Three::begin_frame`. The grid calls nodes without the engine's `beginFrame`, so there the
  layers' frame never moves and turns add up (both sides alike); `native/flows/look-at.latch`
  runs it through the engine: two Look Ats on one box, and one on a box Transform 3D poses
  afresh each frame. Sabotage of the restore: grid passes, the flow catches it (357 differ).
- **Texture Display** stays: its only output is the node's preview canvas, which a grid can't
  record (wired textures are handles there) and a native runtime has nowhere to show.

## 2026-12-19 (afternoon): the GPU host draws 3D through three.c (branch `rust-rework`)

- **CI**: the pushes of 9cdf8211 and be8ab483 had failed Native Replay on both architectures:
  Bellows Granular and SFZ Instrument's note 64.5 came out 1 ulp apart. V8 takes `Math.pow`
  from the platform's libm, glibc on CI and Apple's here, and native uses musl's; for
  2^(k/12) they part at k = -6, -3, 9, 10 and 11. Both nodes allow 4 ulps now, as Bellows
  SoundFont already did (352b2c07, CI green on it).
- **The draw** (`latch-gfx` `gpu3d.rs`, `gpu.rs` `three_render`): three.c on latch-gfx's own
  wgpu device, set up as the app's `ThreeRenderer`, mirroring the store into three.c objects
  each draw and copying its picture into the node's texture (flipped to latch-gfx's rows,
  un-premultiplied for the canvas path as the app's 2D-canvas copy is). Details and what isn't
  drawn yet: `plans/N9_3D_2026-12-18.md` §3 step 4. `ThreeDraw` names its node (`owner`), so a
  canvas draw's texture is `three-<node>` and is freed with the node; Depth Mesh keeps its whole
  index in `buffers` for the draw.
- **three.c's `last_error` is sticky**: it keeps the first note for good (a material it has no
  program for, say), and the draw goes on without what it names. The host first treated it as
  a failed draw, so one wireframe mesh blanked Neon Hills for every later frame.
- **The fork's first addition**: `virgilvox/three.c` branch `webgpu-screen-msaa` (6908321, the
  submodule's commit now). Antialias only reached GLES; WebGPU drew one sample. The upstream
  PR waits on a test in three.c's own suite (Linux, EGL, Dawn), which this Mac can't build, and
  the fork has Actions off: his call whether to turn them on.
- **The pixel check against the app**: `tests/pixels/three.ts` (in Chrome, through the app's own
  renderer and Render 3D's copy) and `latch-gfx/tests/pixels3d.rs`, six scenes. 0.4 to 0.8% of
  pixels differ by more than 1 level, all on edges (Chrome's and Metal's MSAA); a translucent
  surface differs by 15 to 19 levels, because the node renderer three.c follows blends in
  linear light and the app's WebGL renderer blends encoded colours. Native keeps the node
  renderer's blend (N9 §2's rule); matching the app would take materials encoding their own
  output, as r187 does for XR layers.
- **Whole flows**: all 16 3D gallery flows run through `latch run --frames 30 --png` and were
  looked at. Nine draw with nothing said; the others name their gaps (environment, effects,
  maps, wireframe, quarks' sprites, a tube). Frame by frame the CLI is offline, so
  animated-model's model and splat-galaxy's sample didn't load there.
- **Counts**: unchanged (346 of 408, 69 of 111): every 3D node already built its scene; this
  makes those scenes visible natively.

- **Then the environment and tubes** (second commit): Environment 3D's room and sky through
  three.c's PMREMGenerator (the sky's shader ported to WGSL), and Line 3D's tube built natively,
  equal to three's buffers to the bit; Pick 3D tests tubes now too. day-goes-by and
  vase-and-ring draw whole; the pixel check gained `room` and `sky`. Details: N9 step 4.

- **Audit (end of the afternoon):** the diff reviewed. Pick 3D now tests tubes as the app's
  raycaster does (before, it said it couldn't). A PMREM the host failed to make (number 0) is said
  once, as "a texture background", and the draw goes on. day-goes-by's first frame skips three
  meshes because of three.c's light order (said once). Nothing else was found.
- **Render 3D's effects** (`fx3d.rs`, commit 9659a40a): three r187's EffectComposer passes in
  WGSL after three.c draws into an external Rgba16Float + Depth32Float target. Against Chrome's
  composer, one pixel of 76,800 differs past 8 levels. AO isn't ported (no shipped flow uses it).
- **Instances 3D's glow**: the app patches the shader so the glow takes each copy's colour. The
  host drew it white without saying so in the seven gallery flows that use Instances 3D (my
  earlier "nine draw with nothing said" missed it). It is now a three.c generator extension
  (`latch-three/extensions/glow.mjs`), built at run time by the fork's builder, which needed a
  second fork commit (80d259b on the fork's `latch` branch: x-states load `ext-<name>.mjs`). The
  `glow` pixel case puts every difference past 8 levels on a silhouette edge. Loading a
  described InstancedMesh (three writes it as `Mesh`) makes an InstancedMesh again.
- **Main checked** (he asked): `origin/main` (28d78b18) is in `rust-rework`; the local
  `release-1.12`/`release-1.13` branches are old (forked at 1.9.0, shipped since); of the open
  fix PRs only #37 (output windows clear first) isn't merged here, and the native window host
  already clears to black and draws without blending.

- **App against native, all 16 3D gallery flows** (the app's Main Output preview after 4 s of
  play in Chrome, beside native's frame 240): the same pictures, except what was already known
  (Neon Hills, Spark Fountain, Splat Galaxy) and two found this way:
  - **Animated Model 3D drew nothing on the wall clock** (0d31c539): the live host gave a fetch
    without a timeout (three's loaders, splats, MIDI files) a 1 ms limit, so GLTF Loader, Splat
    Loader and MIDI File Player aborted every load. Frame-by-frame runs are offline by design, which
    hid it. Now its model loads and plays.
  - **Sound City is flat natively**: its towers follow an Audio Analyzer on a synth, and the CLI has
    no audio host yet (N6's cpal step, his call on bellowsjs 1.0.0), so every analyzer reads
    silence. Not a 3D gap.
- **Wireframe** (fork 80196a1 on `latch`, LATCH 3ed8edc8): r187's wireframe index (each
  triangle's edges) as a line list, ranges doubled, same program; shadow casters solid; GLES and
  BatchedMesh still refuse it, saying so. Pixel case `wireframe`: every line where Chrome's is, at
  its colour, but WebGL's (ANGLE) and wgpu's (Metal) lines cover a multisampled pixel differently.
- **Material maps** (a2a1b991): a texture on a wire into a material is latch-gfx's own texture,
  wrapped for three.c with no copy (`t3_texture_from_wgpu` over latch-three's handles), sampled raw
  as the app's `CanvasTexture` (row 0 the bottom on both sides, so no flip). Pixel case `maps`:
  inside, texel for texel; the differences are outlines. A map whose min filter reads mips (the
  app's `CanvasTexture`, not a video's) is drawn from a mipmapped copy, its levels made each draw
  as WebGL's `generateMipmap` makes them at each upload (latch-gfx `mips.rs`: a 2 × 2 box per
  level, in stored values; an sRGB map's in linear light, through sRGB views, as SRGB8_ALPHA8's
  are). `maps` went from 21.99‰ to 12.88‰; `points` (an sRGB dot) from 63.63‰ to 73.68‰ past 8,
  held at 75: its blend difference dominates. (a33b5dec went out with `points` over its old hold:
  the gates' check missed a `test result: FAILED` line; now grepped for.) Pixel case `mipmaps` (a fine checker on a floor into the distance):
  5.69‰ past 1, 182.85‰ without the mips.
- **Heightfield 3D** (0666e65d): three.c has no displacement or bump map, so they are LATCH
  extensions written as r187 builds them (`heightfield`, and `heightwire` without the bump, as
  r187 drops the bump for wireframes; WebGL keeps it). The host fills each material's map and
  scales from a hook. Neon Hills draws whole. Pixel cases `heightfield` and `heightfield-wire`.

- **Particles 3D's sparks**: a three.quarks batch now keeps `instanceCount` as quarks sets it
  (0 at setup, the live count each update, 0 for a batch with no system), on both sides, and the
  native store keeps the instance buffer itself (`buffers.instance`, not described). The host
  makes each `VFXBatch` an InstancedMesh of quarks' quad, each particle a copy whose five
  attributes (`offset`, `rotation`, `size`, `uvTile`, `color` as `particleColor`) are split from
  the interleaved buffer, drawn by the `quarks` extension (quarks' `SpriteBatch` shader: billboard
  in view space, colour times sprite, unencoded as quarks' fragment is) with the node's 64×64
  radial-gradient sprite made natively. The scene reader now follows items inside a plain object
  (a ShaderMaterial's `uniforms.map`). Pixel case `particles` (Spark Fountain's system stepped a
  second): every spark where Chrome's is; each a little brighter and wider, because additive
  sprites blend in linear light here and encoded in WebGL (N9 §2). Spark Fountain draws whole.

- **Gaussian Splat's splats**: the native read keeps each splat as Spark's packed encoding rounds
  it (`encode_packed_splat` read back: f16 centre, 8-bit colour and opacity, log scales, an
  octahedral quaternion) on the splat object (`buffers.splats`, not described). The host makes a
  `SplatMesh` an InstancedMesh of Spark's quad, its splats sorted back to front by distance each
  draw (`sortRadial`), recoloured and faded as SplatMesh does and rounded as Spark's accumulator
  packs them, drawn by the `splat` extension (Spark 2.4's `splatVertex`/`splatFragment` at
  SparkRenderer's defaults; double sided, as Spark's material is: the ellipse's second axis
  mirrors the quad). Spherical harmonics aren't drawn (said). Pixel case `splats` (the galaxy
  sample): every splat where Chrome's is; faint ones sum brighter (the linear blend, N9 §2).
- **Live fetches**: a request with no method is a GET (it went out as `undefined`), and a relative
  URL is resolved against the page as `fetch` does; a `sample:` id the asset folder hasn't is the
  site's `/samples/<file>`, as the app's `getAssetUrl` answers. With `--realtime` Splat Galaxy
  loads its sample and draws whole, bloom included.

- **Environment 3D's HDRI**: `latch-gfx` `hdr.rs` is r187's `HDRLoader` (the header, run-length
  scanlines, half floats truncated as `DataUtils.toHalfFloat` writes them, its error messages).
  The renderer loads on a thread through a `Fetch` the live host gives it (`Gfx::set_fetch`:
  data:, http(s) and relative URLs as three's FileLoader fetches them, its `HttpError` message),
  uploads the half floats as three does (`flipY`) and hands them to `fromEquirectangular`. Pixel
  case `hdri`: light and background as Chrome's; outlines differ, as in every case.

- **Audit (evening)**: the four commits' diffs (51400717..74c11e1c) read again, and `hdr.rs`
  line by line against r187's `HDRLoader.js`. Found and fixed:
  - **userData**: the reader followed `{id}` inside `userData` as a described item. A glTF
    model's extras with an `id` key named a wrong item, or failed the load ("named before it was
    written"). Described data is copied as it is now; unit test in `describe.rs`, with the
    `uniforms` case from the sparks commit.
  - **The loader's edges**: an empty first line is "no header found"; a body of two bytes is run
    length to three (`buffer[2]` undefined reads 0), so "wrong scanline width"; a height of 0
    is "Memory Error: unable to allocate buffer space"; a size no ArrayBuffer holds fails as
    Chrome's allocation does instead of aborting the process. Tests for each.
  - **The upload**: where WebGL's fails (no texels, a side past the GPU's largest, fewer half
    floats than the size needs) the texture is incomplete and samples opaque black; natively it
    is now that, not an error or a half-filled texture.
  - **Texture size**: the device asked wgpu's default limits, 8192 a side; WebGL's
    MAX_TEXTURE_SIZE on a Mac is 16384. The device now takes the adapter's resolution limits
    (`Limits::using_resolution`), so a 16K HDRI or a canvas past 8192 draws as in Chrome. Every
    pixel case holds unchanged.
  - **Open File's URL into HDRI URL** (Environment 3D's own help says to): that URL is a
    `blob:` one natively too. The asset store's `blob:` table is shared now (`assets::Blobs`),
    and the renderer's fetch reads it; a revoked URL fails as Chrome's fetch does.

- **Render 3D's Include Depth is broken in the app (main), found before porting it.** Checked in
  Chrome (the gallery's Spinning 3D Torus, nothing else changed): with Include Depth on, the
  node's own preview says "No texture" and Main Output "No Input", wired to Texture or to Depth;
  off, the torus draws. With it on (and no effects or tone mapping) both outputs are raw
  `WebGLTexture`s of the 3D renderer's context (`ThreeRenderer.render(..., true)`), which no 2D
  consumer reads (another context's texture), and Material 3D's `createTextureFromWebGL` reads a
  depth texture as colour. Not ported: native would either copy a broken output or invent one.
  His call what depth should be (a grey canvas, 0 near to 1 far as the code's comment says, is
  the obvious fix on main; linear or buffer depth is the choice). No shipped flow uses it.

- **Sized points** (commit after the audit): three.c, like r187's node renderer, draws a
  `Points` a pixel wide whatever its size, and a native Points 3D past 16 points wasn't drawn
  at all (its position array is a hash in the store). Now a `Points` with a PointsMaterial is an
  InstancedMesh of a quad, one copy a point, drawn by the `points` extension with WebGL's point
  rule: size times half the drawing height over depth when attenuated, clamped to Chrome's 1 to
  511 (measured), the map at `gl_PointCoord`, which is the quad's uv. A point whose centre is
  off screen still draws its visible part, as Chrome's does (measured). Points 3D keeps its
  buffer for the host (`buffers.position`) and marks its dot (`buffers.sprite`), which the host
  draws itself (`radial_sprite`, Chrome's alpha bytes checked in a unit test). Pixel case
  `points`: every point in place and at size; translucent edges brighter (N9 §2).
- **Depth to 3D's point cloud**: its ShaderMaterial on the same quad, through the
  `depthpoints` extension (its node's point shader in TSL; uniforms per material through the
  hook, as heightfield's). Pixel case `depthPoints`: the picture-coloured sheet as Chrome's.
  The scattered sheet can't match: its hash, `fract(sin(x) * 43758.5453)` at x near 10^5,
  follows the GPU's `sin`, which Chrome's GPU gets wrong by up to 0.025 there (measured against
  an f32 emulation: given that GPU's sin, the hash is Chrome's on all 576 points; no emulation
  of the sin matches). The app's scatter is a per-GPU pattern even between browsers.

Next: 3D Model's textures (three's ImageBitmapLoader path: a scripted createImageBitmap in the recorder, a native decode, the loader's texture promises), then VRM toward Avatar; splats' spherical harmonics; Render 3D's depth after his call on the app's fix;
Sound City waits on the audio host (his call).

## 2026-12-19 (late morning): Audio Player natively (branch `rust-rework`)

- **Pushed first**: 2502278a (the NaN hash fix) and be8ab483 (Depth to 3D), after green gates.
- **Audio Player** (8a2a5570): the node reads back what Tone keeps (`player.state`, `loaded`, the
  buffer's length), so `audio/player.rs` keeps it as Tone 15 does: the player's StateTimeline
  (memory 100, increasing, compared within a microsecond), its ToneBufferSources and where each
  Web Audio source is (its rate set at `now()`, its loop as the spec bounds it), each ending when
  the clock passes Tone's stop timeout or the buffer's end, and the buffer reversed in place.
  The fake (`tests/helpers/fakeAudio.ts`) got the same Player on Tone's own StateTimeline, a
  ToneAudioBuffer, `Tone.now()`, `createBuffer`, and PCM capture's tap posting 4096-frame
  blocks. Pitch is bellows' offline phase vocoder (`bellows/spectral.rs`), with bellows' FFT
  moved to `bellows/fft.rs` and given its inverse; the tap's analysers use it from there,
  unchanged. A Player's `start`/`restart` log their offset: `Net::audio_call_with`.
- **Where the browser's between-frame work lands natively**: sources end at the frame's start;
  fetched files go to the decoder, capture blocks arrive and a stopped capture finishes, then a
  pitched copy whose 150 ms passed is swapped in, all before the node runs (Stop waits for a due
  pitch, as the app's settle does); decoded files load (and autoplay) and capture worklets are made
  after the frame. A capture's own blocks of a Stop frame came before the Stop in the app, so only
  later frames' blocks end its wait.
- **App behaviour kept, worth his look (main)**: (1) Speed changed after a clip ended, or Loop
  turned on after Stop, puts Playing back to true with nothing playing: Tone 15's
  `getNextState` finds the stop that already passed and cancels it. (2) A URL changed while
  another loads: the old load still runs the node's `onload` (Loading goes false while the new
  file loads), and if it fails its error shows on the new one; after Stop a failing load disposes
  its player again and drops the new player's `audioNodes` entry. The port keeps both.
- **Checked**: four stories (transport, loading, pitch, recording), 92 frames exact, the
  pitched buffers' hashes included; V8's `Math.pow(2, k / 12)` matches libm's bits for every
  semitone (a unit test); the analysis nodes and every flow as before. Sabotages (Speed keeping
  a passed end, a stale load's `onload` skipped, `princarg` flooring, the swap's playhead at this
  frame's Speed): all caught, the last after a Speed change mid-wait was added to the story.
- **Not recorded**: a wired URL that isn't a string (Tone holds it as the buffer and never
  loads; the port does too) and a capture with nothing left to flush (the 200 ms wait).
- **A gap noted, not fixed**: the Stop and delete order of the bellows managers differs between
  the native `Audio` (bellows, fx, workstations, singers, granular, soundfont, sfz) and the
  lifecycles as vitest registers them (bellows, bellows-voice, bellows-fx, bellows-granular,
  bellows-soundfont, bellows-workstation, sfz-instrument). It only shows in a flow stopping
  several of them at once, and the app's own import order may differ from vitest's: worth
  measuring in the app before changing either.
- **Counts**: 346 of 408 node types, 69 of 111 shipped flows (Audio Player finishes none alone).
  What's left without a decision of his is the GPU host's draw.

## 2026-12-19 (morning): Depth to 3D natively, and a CI fix for NaN hashes (branch `rust-rework`)

- **CI fix** (2502278a): the pushed 9cdf8211 failed both Native Replay jobs, GPU Particles'
  positions in three grid frames. A long float buffer is hashed over its bytes, and a NaN keeps
  the sign the processor gave it: x86's NaN from Infinity - Infinity is negative, Arm's positive.
  CI records on Linux x64 and replays on x64 and arm64; this Mac records and replays on Arm, so
  it matched here. The recorder's hash now writes every NaN as V8's one NaN (the native hash
  already did), with a unit test that fails without it.
- **Depth to 3D** (this commit): the maintainer's `hackbuild-depth-mesh` crate (the one
  @hackbuild/depth-mesh 0.2.1's wasm is built from, at the rev hackbuild-biosignal is pinned to)
  makes the cloud and the relief natively; the node's own JS around it (reading Depth
  Estimation's map in any typed array, the cloud's camera frame and texture coordinates, the
  relief's photo heights with their blur, the healed and flipped heightfield, the STL and PLY
  exports) is `latch-gfx/src/depth_mesh3d.rs`, its three.js rig `three/depth_mesh.rs`. Export is
  a press (`ctx.take_press`) saving through the host (`save_file`); a coloured PLY reads the
  picture back through `Canvas2d`. The relief's promise settles before the frame is recorded,
  so its solid is in that frame's object and its count and status in the next frame's outputs,
  as the native code orders them.
- **ShaderMaterial uniforms are described now** (both describers): a ShaderMaterial's uniforms
  are checked, by three's `is…` flags, since three.quarks' sprite batch makes its
  `mapTransform` with its own copy of three under vitest. Particles 3D's batch gained its
  sprite (a 1×1 white DataTexture, made once and kept over Stop) and identity `mapTransform`
  natively; Particles 3D and the two particle flows re-recorded, all exact. `defaults.json` got
  DataTexture. The net recorder now presses any named button of a node (`step.action`, Depth to
  3D's Export), catches `downloadBlob` as `saveFile`, and stubs `WebGLTexture` as the grid does.
- **Checked**: Depth to 3D 1184 cases (two stories, a refused-map sequence and the grid), 1875
  frames exact and 3 within 1 ulp (`Math.tan`); Particles 3D 1796 cases exact; every flow as
  before. Sabotages: always rebuilding, retrying a refused map, the relief's waiting status:
  all caught.
- **An app bug, on main, kept in the port**: Depth to 3D's Depth slider shares its id with the
  Depth input, and `ctx.num` reads inputs before controls, so with a map wired (always, in use)
  `ctx.num('depth', 1)` is the wired object, not a number, and gives 1: the slider does
  nothing. Renaming the control (with a `migrate`) is a main fix for him to call.
- **A recorder gap, noted**: the fake canvas has no `createRadialGradient`, so Points 3D's dot
  and Particles 3D's sprite canvas are recorded (and ported) as their no-gradient fallbacks.
- **Counts**: 345 of 408 node types, 69 of 111 shipped flows. Depth to 3D's three flows also
  need Depth Estimation (an AI model, N7), which would now finish four. Next: audio-player, then
  the GPU host's draw.

## 2026-12-19 (early morning): Bellows SoundFont, Bellows Granular and SFZ Instrument natively (branch `rust-rework`)

- **Bellows SoundFont** (ecececd3): bellowsjs 1.0.0's SF2 reader and `samplerBankFromSf2` in
  Rust (`latch-nodes-pure/src/bellows/sf2.rs`), and the soundfont manager on the shared kernel
  (`audio/soundfont.rs`): a font by URL or library id, read, its presets listed in bank and
  program order, the last four kept (LRU), each preset's bank sent to a kernel once. The stories
  write SF2 files byte by byte (key and velocity splits, global zones, a stereo pair, loops and
  offsets, 24-bit samples, ROM and missing samples, every malformed file bellows names).
- **A host decode call** (e866d498): `decodeAudioData` is `Net::audio_decode` /
  `audio_decoded`. The recorders' fake decodes WAV itself (`tests/helpers/fakeDecode.ts`: 8, 16,
  24 and 32-bit integers, 32 and 64-bit floats, plain or extensible, resampled linearly) and
  `latch_core::wav` is its twin number for number, so a recording logs only
  `['audioDecode', bytes, fnv, rate]` and the replay decodes the same bytes. A native host gets a
  WAV reader from it; other formats wait on a real decoder (symphonia, say), which can't be
  bit-exact with a browser's anyway. Decodes land after the frame: shared modules got an
  `after_frame` hook (`Shared::after_frame`, run after the nodes' own), which the engine and the
  single-node runner call.
- **Bellows Granular** (e866d498): a file fetched (or asked of the library), decoded at 48 kHz,
  mixed to mono and cut to a minute, kept six deep across Stop (never one a node wants), its
  grains sent once a kernel (`registerGrain` under the next channel's number), params ramped
  live and the stepped ones set.
- **SFZ Instrument** (this commit): bellowsjs' SFZ reader (`bellows/sfz.rs`: headers and their
  inheritance, `#define` with its bounds, note names, comments, CR and CRLF lines) and
  `samplerBankFromSfz`, with each sample fetched next to the .sfz in turn (the `url` crate
  resolves them as `new URL` does) and decoded at the kernel's rate. A folder picked with the
  node's button is the browser's: no native host has a folder picker, so only URLs load. Found
  while writing its stories: bellows strips `//` comments anywhere on a line, so a sample written
  as `sample=https://…` is the path `https:`, which resolves to the .sfz itself. Kept as it is.
- **Checked**: SoundFont 83 frames, Granular 59, SFZ 63, all exact; every vector and flow
  replays as before. Sabotages, batched: four on SoundFont (cache size, an evicted load's error,
  the stereo pair's right half, the bank sent again), four on Granular (one, the cache keeping the
  file a node wants, can't show with one node: its file is always the newest), four on SFZ, all
  others caught.
- **Counts**: 344 of 408 node types, 69 of 111 shipped flows (none of these is in a shipped flow
  that has everything else native: air-harp's Granular also needs MediaPipe). Audio's left:
  audio-player (Tone.Player's loading and transport, bellows' offline pitch shifter, PCM capture
  for recording), audio-to-midi and stem-split (AI models).

## 2026-12-19 (after midnight): Particles, GPU Particles, Points and Gaussian Splat natively (branch `rust-rework`)

- **Particles 3D** (c0e477d5): three.quarks 0.18.0's systems as the node builds them
  (`latch_core::three::particles`): cone, sphere and point emitters drawing `Math.random` in
  quarks' order, the looping emission and its waiting count (what Burst adds to), colour and size
  over life, gravity kept at world down from a turned emitter, one sprite batch per blending
  whose instance buffer doubles as particles outgrow it. A new system steps twice in its first
  frame, as quarks' renderer re-adds it inside its own `forEach`. spark-fountain-3d replays whole.
- **GPU Particles and Points 3D** (a257dd24): GPU Particles runs its presets on the CPU, as the
  app does without WebGPU (up to 20,000; a custom WGSL kernel says it needs WebGPU), each build
  landing the frame after it starts; Points 3D draws its buffer or a list through one interleaved
  attribute with its dot texture (`three::points`). The recorders hash a float buffer's numbers
  past 48 (`$f32`), as a geometry's are. Points' colour is within 4 ulps (`Math.pow`, sRGB to
  linear), like the other 3D nodes. New flow `native/flows/gpu-points.latch`.
- **Gaussian Splat** (03a40039): files are read by **spark-lib**, the Rust Spark's wasm is built
  from (MIT, sparkjsdev/spark at v2.4.0, ffe210dc), so counts and errors ("Unknown file type",
  "Invalid PLY file") are Spark's own; the node (`latch-net/src/splat.rs`) runs loads as Spark
  does: a URL through one of four workers (a fifth waits, a superseded load holds its worker until
  its fetch ends), a data: URL read in place, a library file looked up and fetched first. Its
  group is live (`Three::live`): Group 3D now holds such an object as it is rather than a copy, as
  the app's does. The recorders run Spark's inline worker in the test's own thread
  (`tests/helpers/fakeWorker.ts`, `prepareSpark()`); the grid's `letGo` rejects the fetches of
  loads that were still waiting for a worker; the flows' library answers samples from the site
  (`getAssetUrl` mocked in flows.test.ts) and `latch-core/src/samples.json` (kept equal to
  `SAMPLES` by `tests/unit/vectors/samples.test.ts`) gives the native host the same table. New
  flow `native/flows/splats.latch` (the sample by id and by URL, a 404, a missing id, a data: SPZ,
  Group 3D, a wrong format, Stop, a delete, a clear). Natively there's no progress percent and a
  library file's name isn't known (pick a format for .splat/.ksplat library files); nothing draws
  splats yet: three.c has none, so the GPU host's draw will need its own splat pass.
- **What the whole suite's recording showed** (fixed in the next commit): GPU Particles' `gpu.test.ts`
  (a fake WebGPU device) and Gaussian Splat's `node.test.ts` (a stand-in for Spark) were recorded
  once their nodes were in `ported.json`; both skip recording now. And since the flows' recorder
  serves `/samples/` paths to a plain `fetch`, gallery-midi-file-song's two MIDI File Players
  really load and play the song in its recording (before, the fetch never settled); the replay's
  host answers such a fetch from the site too, and the flow replays exactly, all 4,200 outputs.
- **Checked**: Particles 3D, GPU Particles (2,393 frames), Points 3D (809) and Splat 3D (495) and
  the gpu-points, particles, splats, spark-fountain-3d and splat-galaxy flows replay exactly or
  within their ulps. Sabotages: four on GPU Particles and Points, four on Splat 3D (worker count,
  the old splats kept while a new source loads, Group 3D copying a live group, the tint's
  conversion), all caught.
- **Counts**: 341 of 408 node types, 69 of 111 shipped flows. What's left that finishes a flow
  without a call of his: none. Every remaining flow needs MediaPipe, an AI model (N7), avatars,
  OpenCV (decision 7), WebXR, ffmpeg or video recording. Next: nodes that finish no flow yet but
  need no decision (the audio decode path: bellows-granular, audio-player; depth-mesh-3d), then
  the GPU host's draw.

## 2026-12-19 (morning): Clip Player and 3D Model natively (branch `rust-rework`)

- **Clip Player** (15892fb4): three r187's AnimationMixer, actions and PropertyBinding in
  `latch_core::three::animation`, the node in `latch-gfx/src/clips3d.rs`. The grid's `rig3d` is a
  rigged object with clips; 1,298 frames exact, three sabotages caught.
- **3D Model** (91f2f5fb): three 0.187's GLTFLoader for glTF and GLB in `latch-net/src/model/`,
  written from its source, down to the order attributes are set in (the order their promises
  resolve) and `createUniqueName` turning `Object.prototype` names into `_NaN`. Fetches are the
  host's, one per URL across loads and Stop (FileLoader's table); a superseded load finishes and is
  dropped. Not natively, each with its own error: textures, morph targets, Draco, meshopt, plugin
  extensions, OBJ/FBX/USD. Four net stories (a kit glTF of every primitive mode, material path and
  accessor kind, the Robot GLB with 65 bones and 21 clips, errors, Stop, a URL superseded mid-load):
  49 frames exact on the first replay; sabotages of attribute order, skin-weight normalising and
  the stale-load check caught. One kept that can't show: the interleaved offset only reaches
  Pick's vertex buffers, which the description doesn't hash (the formula is three's).
- **Choices made**: requests resolve against `Net::page_url` (the recorder's page is
  `http://localhost:3000/`, a live host's default `https://latch.design/`); a library file is
  taken as glTF; the native fetch has no `statusText`, so the 201 story's was dropped.
- **Flows** (e03b7530): flows.test.ts answers three's `Request` fetches of the site's own files
  (public/) and a glTF's data: buffers at once, and the replay serves public/ through
  `Net::fetch_file`. animated-model-3d records with its model and plays its clip; all 90 flow
  recordings replay exactly. 337 of 408 nodes, 67 of 111 flows.
- **The grid** (9b2b2554): the whole-suite recording also ran 3D Model through the grid, where
  its fetches went to happy-dom and three's FileLoader table (the page's) joined later cases to
  earlier cases' waiting requests. The grid now sends them to the scripted network, settles them
  in the frame, and fails what a case left waiting before the next. That showed two things the
  stories hadn't: a URL that isn't a string fails in `extractUrlBase` ("url.lastIndexOf is not a
  function"; an array has one, and FileLoader joins it), and any format but glTF, OBJ or FBX goes
  to USDLoader. OBJ, FBX and USD files are now fetched natively too, then refused. Motion's tests
  run Clip Player on avatars and are no longer recorded (`skipFile`).
- **Next**: particles-3d (three.quarks; spark-fountain-3d) and splat-3d (Spark's loaders;
  splat-galaxy), each +1.

## 2026-12-19 (early morning): Mouth Voice and Mouth Calibrate natively (branch `rust-rework`)

- **The last voice nodes**: `audio/mouth.rs` reads a face's blendshapes and landmarks into a mouth
  (mouthFeatures.ts and Mouth Voice's chart, sounds and onsets) and runs Mouth Calibrate's
  guided run; the singer manager gains `vocal_shape` (each live param posted only when it moves).
  The tongue reading (`readTongue`) isn't native: it needs the video's pixels, and reads as "can't
  tell", as the app's does in the dark. Natively a calibration whose `rest`, `vowels` or `scale` is
  `null` counts as none, and a `null` vowel as an empty one; the app throws on those later, where
  it first reads them.
- **Unit tests that mock a manager**: Beatbox's `node.test.ts` mocks the singer manager, so once
  the node was in `ported.json` its runs were recorded and 31 frames failed the replay. It and
  Mouth Voice's test now call `__latchVectors?.skipFile()`, as the 3D tests do. Check for a
  `vi.mock` in a node's tests before porting it.
- **Checked**: 53 and 106 frames, exact on the first replay. Eight sabotages; three survived the
  first stories and were caught once the stories had frames for them (N6_VOICE step 4). 335 of 408
  nodes, 66 of 111 flows; mediapipe-face would now finish four.
- **Next**: gltf-loader with clip-player (+2 and +1), particles-3d, splat-3d.

## 2026-12-19 (small hours): Singer, Beatbox and Voice Keys natively (branch `rust-rework`)

- **Merged main** (the holiday flows, faster big flows): eslint's ignores kept from both sides.
  The PR had gone CONFLICTING, and a conflicting pull request gets no CI run, which is why
  0c6dffe6 never showed one. 111 shipped flows now; the four new ones need MediaPipe, avatars or
  glTF.
- **Bellows Singer, Beatbox, Voice Keys** on the singer manager (`singer.rs`, the melodies in
  `melody.rs`, the nodes in `audio/mod.rs`; Speak and Singer share `run_line_voice`). The
  manager gains `freq_of`, `on_at` and `off_at` for notes through the instance's tuning and held
  keys.
- **Story traps**: stories get no control defaults (Singer's lyrics and melody must be set), a
  trigger held `true` on frames in a row fires once (space presses out), and a line posted while
  another still sings is trimmed away, so later lines in a story follow a Stop.
- **Checked**: 62, 57 and 46 frames exact on the first replay, Speak's 55 too after the refactor.
  Eight sabotages, seven show; the eighth is equivalent (N6_VOICE). 333 of 408 nodes, 66 of 111
  flows.
- **Gates**: a full vitest beside a cargo build timed out 11 tests (7 to 18 minutes each); every
  one passes alone. Don't compile while vitest runs either. Committed as c61d7005.
- **Next**: bellows-mouth-voice (and mouth-calibrate, the same mouth reading), then gltf-loader
  with clip-player (+2 and +1 now), particles-3d and splat-3d.

## 2026-12-18 (late night, 5): Bellows Speak natively, type-to-speak (branch `rust-rework`)

- **Bellows Speak** (`latch-nodes-pure/src/audio/singer.rs`; the node in `audio/mod.rs`):
  bellows-voice's `Singer` and LATCH's singer manager on the shared bellows kernel, over
  latch-voice's text layer. The plugin and dictionary loads land as the node returns, after the
  kernel's boot. The articulator probe is made and stopped as the app does, but nothing reads what
  it hears (the recorder's probe is posted no frames either), so the mouth outputs read 0 on both.
- **Recorder changes**: vitest inlines bellows-voice (`server.deps.inline`) so the voice registers
  on each story's fresh bellowsjs; fakeAudio logs the probe's worklet node and its port posts; the
  net and flow recorders reset the singer manager per voice story or flow (the page keeps the
  dictionary once loaded, and a later story would otherwise never wait for it).
- **Checked**: three stories, 55 frames exact on the first replay; type-to-speak's 600 frames
  exact. Eight sabotages, seven show; the eighth (past sung windows kept) is equivalent.
  330 of 408 nodes, 66 of 107 shipped flows.
- **Gates**: the four physics tests that failed in the last full run (two grid timeouts at 60 s, two
  physics-body tests at ~7 s) failed under the load of a second vitest run beside the gates; each
  passes alone.
- **Next**: bellows-singer, beatbox, vocal-keys and mouth-voice on the same manager (nodes, no flow
  alone: theirs need MediaPipe or speech recognition), then particles-3d, splat-3d and
  gltf-loader with clip-player, the flows open without a call of his.

## 2026-12-18 (late night, 4): the vocal engine natively (branch `rust-rework`)

- **main moved**: the maintainer's 0ec8ce59 (Pose Estimation follows several people) made CI's
  merge ref fail the native defs snapshot. Merged main into the branch (72f8fac1) with the defs
  regenerated; Pose Estimation isn't native.
- **The vocal engine** (`latch-audio`: `src/vocal.rs`, `cpp/vocal.cpp`, build.rs builds
  bellows-voice's C++ as its plugin module is): bellows' `VoicePool` over the C++ `VocalVoice`,
  a foreign channel on the module's callbacks (`Hosted` now carries the param names, and the
  callbacks' state is set for a channel param and a panic as well as a render).
- **Checked** by ten `vocal-*` scores in `_audio` (audioKernel.test.ts runs `voice.worklet` after
  the kernel's script; `tests/helpers/voiceLines.ts` composes speechScore's lines from the
  exports). Held to 1e-3 RMS and 1e-2 of the peak, not bit for bit: V8's `Math` against musl's,
  and Node 24 takes `pow` from the platform (`use_std_math_pow`), so no native libm is every
  recorder's. Measured drift 6e-16 to 1e-3 of the peak; ten sabotages show at 0.088 RMS or more.
  Plan: `plans/N6_VOICE_2026-12-18.md`.
- **Next**: the Singer on the native bellows manager, singerManager.ts, bellows-speak and
  type-to-speak; the probe's frames need modelling in fakeAudio (the recorder's probe node gets
  none today, so mouth outputs would read 0 on both sides).

## 2026-12-18 (late night, 3): bellows-voice's text layer natively (branch `rust-rework`)

- **The plan**: `docs/agents/plans/N6_VOICE_2026-12-18.md`. The five voice nodes (bellows-speak,
  bellows-singer, vocal keys, beatbox, mouth-voice) stand on one Singer; bellows-speak alone
  finishes type-to-speak. Three layers: the text layer (pure), the vocal engine (a bellows plugin,
  a foreign channel under bellowsjs 1.0's WebAssembly kernel), the manager and nodes.
- **`latch-voice`**: bellows-voice 0.9.0's text layer, from its TypeScript (the submodule
  `native/third_party/bellows-voice` at `v0.9.0`): the English reader (homographs, function words,
  irregulars, 299 letter-to-sound rules, lexical sets, syllabification), IPA between slashes, the
  router, accents (31, generated with the voices, shapes, settings, phonemes, beats and engine
  params into `src/data.rs` by `gen/data.mjs` from the package's exports), allophones, numbers as
  words, CMUdict (decoded from the submodule's `cmudict-data.gen.ts` as `dict/cmudict.ts` does),
  pronounce and toIPA, planSung, speechPlan, speechLine, beat patterns, sungEvents with the
  release rules and the glide lead.
- JavaScript semantics where they matter: regexes through `regress` (lookbehind, `\p{L}`, `u`;
  `re!` compiles a literal once), `String.prototype.normalize` through ICU4X, `split(/\s+/)` on
  JavaScript's white space, UTF-16 lengths and slices where the TypeScript counts units, V8's sort
  where a comparator could be inconsistent, `x || y` on numbers. The WeakSet of English syllables
  is a flag on the syllable (a melisma's copy is not English, as in the TypeScript).
- **Checked** by `tests/unit/vectors/voice.test.ts` → `_voice/*.json`, the package's own results
  (speechLine composed from its exports, which don't include it), replayed by
  `latch-voice/tests/vectors.rs` (objects compared by key, numbers to the bit or within 4 ulps,
  counted): lyrics 909 exact, IPA 4116 exact (every 50th CMUdict word with and without the
  dictionary), numbers 187, CMUdict text 1, planSung 133, sungEvents 532, beats 106 all exact;
  speech 194, 38 of them within 2 ulps (`2 ** x`: libm's pow against V8's).
- **Sabotage**, one batch of 14 on branches the corpus might have missed: all show (the fewest:
  a dropped full stop after an initialism, 1 + 5; vocalized l, 3).
- **Next**: the engine. LATCH plays the TypeScript engine (`b.use(mod.voice)` in bellowsManager),
  so native C++ (musl's libm) can differ in last bits; the audioKernel recorder will load
  bellows-voice's `worklet.js` after the kernel's and record vocal scores with the probe. A
  native foreign channel: bellows' VoicePool (steal order, finite params only, `seed::v<i>`
  labels) over `VocalVoice` through a C shim, on the kernel's
  `host_ch_*` callbacks. Then the manager (layNotes for `{hz}`, `{seconds}` and MIDI notes,
  paramIndex, reserveNoteIds, contextState, onUntimedParam) and bellows-speak.

## 2026-12-18 (late night, 2): Text 3D; 329 node types, 65 flows (branch `rust-rework`)

- **Text 3D** (`latch-gfx/src/text3d/`): the font read as opentype.js 2.0 reads it (`font.rs`:
  TTF and WOFF, its tables inflated with miniz_oxide as tinf does; cmap formats 0 in Mac Roman, 4,
  12 and 13; head, hhea, maxp, post, loca, glyf with composites, hmtx; then `addGlyphNames`'
  checks), each glyph turned into three's typeface glyph (`typefaceGlyph`), then three r187's
  `createPaths`, `ShapePath.toShapes`, `ExtrudeGeometry` (bevels, the lids triangulated from the
  contracted contour as r187 does, world UVs) and earcut 3.0 (`earcut.rs`, a literal port), then
  `computeVertexNormals` and the node's `translate`. All of it in three's order, f64 as three's
  arrays, f32 where its attributes store them.
- Checked first against the app on every glyph of the built-in font (561, U+0020 to U+024F) and
  eight texts (sizes 0.01 to 100, depth 0, bevel, 1 to 32 segments, rows, each alignment):
  positions, UVs and normals bit for bit (a normal's zero sign aside, which the description's
  hash folds).
- The built-in font (JetBrains Mono, OFL: `latch-gfx/fonts/OFL.txt`) is compiled in. The app
  fetches it on first use; its recorders load it first (`prepare`, from the bundled file), so both
  start with it.
- A Font URL is fetched once it has stayed 0.6 s and is tried again 10 s after it failed. The
  fonts are a `Shared` (`Fonts`), moved on between frames and at the node's run. A failure is
  stamped with the frame's first `Date.now()`: the app's `failedAt` is set in the fetch's
  reaction, before the frame, on the frame's clock, unrecorded.
- The recorder: loadFont awaits `import('opentype.js')` before it fetches, which a browser
  resolves after the frame's tasks. Text 3D now runs `settled` in the net stories
  (`LAZY_NODES`), so its fetch is the frame's that asked, as natively. threeDescribe.ts describes a
  geometry made from shapes by its attributes.
- `primitive` takes a geometry closure (`primitive_with`), fallible as `makeGeometry` is: the
  material is made first. `Three::attribute_geometry` builds an attribute geometry. Pick 3D now
  tests text natively, and an empty `BufferGeometry` is hit by nothing, as three's raycast has it.
- Stories: a WOFF by URL through the settle wait, new words and rows, bevel, alignments, wired
  values, the built-in font and back (waited for, not fetched again), blank text, Stop; the same
  font as a TTF; a 404 kept for 10 s and retried into a failed fetch; typing a URL; one that isn't
  a whole address; ten files opentype.js refuses (each message matched: a signature, too short,
  WOFF2, a flavor, the head's magic, no name table, no outlines, a broken deflate, a table past
  the end, no head); cmaps of formats 12, 13 and 0 (one reaching the glyphs past hmtx's last
  advance), and three it refuses; and a TTF of drawn glyphs (a long loca) with outlines the
  built-in font lacks: straight edges through a point and edges doubling back, upright and level
  (r187's collinear bevel cases), squares nested two of one turning and two of the other (the
  innermost is a hole of the outermost, past two left out), and a contour whose box's middle is
  outside it. 1962 frames, 1877 exact and 85 within an ulp (the default material's colour
  through `Math.pow`, `Parity::Ulps(4)` as the other primitives). The gallery's title-3d: 3600
  outputs, 3591 exact, 9 within tolerance.
- Sabotage, batched: a failure stamped early (29 frames differ), Mac Roman's upper half dropped
  (5), format 12 not stepped (1), no point merge (1767), the side wall's axis tie (3), holes not
  sorted for earcut (56); then, once stories reached them, a composite's dy, the advance carried
  past hmtx, the collinear sign test, a hole's excluded container and the interior point's row
  (2, 1, 2, 3 and 3). Not observable: earcut's z-order hash (it only speeds the same ear test) and
  `typed` reset on Stop (the replay makes the node again).
- A flake seen once, under load (a sabotage run beside a recording): Schedule's grid case
  `0 0 30 2 *` read "the pattern took longer than 1 s to read" (croner in QuickJS has a 1 s
  budget, and that pattern searches years for a 30 February). Not seen in a gates run.
- Not the app's: a CFF font (an OTF) is refused natively ("Text 3D reads TrueType outlines
  natively"); a malformed font fails natively only as far as Text 3D reads it (opentype.js also
  reads its name, OS/2, kern and layout tables); a corrupt deflate stream that tinf would accept
  past the table's length; a surrogate pair cut by the 2000-character cap (the app draws its half
  as the missing glyph; dropped natively).

## 2026-12-18 (late night): Bellows Workstation on bellows' clock; 328 node types, 64 flows (branch `rust-rework`)

- **Bellows Workstation** (`audio/workstation/`): the composer (seeded mulberry32 streams, the
  Markov chains with `Object.entries`' key order, Euclidean patterns, the song forms, every
  style's drums, bass, chords, arpeggio and lead), the tracks (normalising a saved or wired list,
  macros, a track's own rhythm, density's stable hash, the harmony a third under) and the
  manager (voices built and rebuilt per track, the mix and macros only where they changed, the
  delay bus tuned to the tempo, the pending hits and heard position read back, New Seed, GC and
  Stop) are the TS's, in its order.
- **bellows' clock** (`audio/clock.rs`): the transport (tempo map of step changes, swing,
  `scheduleHorizon`) and the lookahead scheduler, in the kernel's `Instance`. A note's `'8n'` is
  now measured on the transport's tempo, as bellows does (the same 0.25 s until a Workstation sets
  one). The kernel stays up while a Workstation's clock runs (`registerKernelClient`).
- **The clock timer in recordings:** bellows runs `scheduler.tick(ctx.currentTime)` on a 25 ms
  `setInterval`, which a browser fires as it likes between frames. fakeAudio.ts keeps that one
  interval and runs it once at the start of each frame (`tickClocks`, after the frame's time is
  set and its timers fire); natively `Shared::frame_start` (new) does the same, in the engine's
  frame and the net replay. Every other interval is the page's.
- Stories: a synthwave band played and edited (energy, a level inlet, tracks added, a sound
  swapped and rung out, macros set and reset, paused, New Seed while running, unwired, Stop); the
  Ember kit on tracks of their own rhythm with a wired seed, a style by name and a wired role list;
  whole pieces at 220 bpm (frames 1 s apart, so the window reaches 1.5 s ahead) of Lo-fi into its
  second cycle, Folk, Ambient, House, Draw, Strike and Synthwave; frames 1 s apart then 0.1 s (the
  window shrinking); and lists that aren't. 477 frames exact; seed-band 6000 outputs exact.
- Sabotage, batched: the catch-up reach (352 differ), the gap's decay (8), the tempo re-set on a
  new piece (23), a macro's reset (1), density's hash (5), `Object.entries`' order of negative keys
  (266), a track's own hit keeping the later note (33). The heard position's `>` against `>=` isn't
  observable (a float time never lands on the frame's).
- `migrate` (1.0's part switches to tracks) natively, checked against the app's in
  `native/defs/migrations.json` (four new cases).
- The gallery's seed-band is native. Flows keep the context's clock at 0, so there the band
  schedules its first 16th and nothing comes due: the stories carry the timing.
- The node's unit test runs against a stand-in manager, so it skips recording (`skipFile`); the
  grid leaves it to its stories, as the other nodes on bellows' shared kernel (`KERNEL_NODES`).
- Not checked by a replay: GC of a playing Workstation (retire with a 1 s release, then the
  kernel let go of when idle); mirrored.

## 2026-12-18 (night): Duck and Wavetable; 327 node types, 63 flows (branch `rust-rework`)

- **Duck** (`audio/duck.rs`): the Follower into the WaveShaper into the Gain's gain, the curve
  4096 points of `duckGain` as f32 (Tone's `setMap`), redrawn when depth or threshold change, the
  release set as `setProp` sets it, the meter read only with a key, and what isn't audio thrown
  at `audio?.connect` (V8's message) once the old input is let go. 761 frames exact.
- **Wavetable**: the started Oscillator in `wavetableState` (disposed after the EQs, on Stop and
  in GC), presets as its type, a drawn wave's DFT as a `PeriodicWave` set on the raw oscillator,
  redrawn only when a point moves past 0.001 or the length changes. `new Float32Array(n / 2 + 1)`
  doesn't throw for an odd n (ToIndex cuts it). `Parity::Relative(2.5e-7)`: a pure tone's DFT
  cancels to ~1e-17 of last-bit noise from `Math.cos`/`sin`, which V8 and libm (and Node 22 and
  24) differ in; network calls now honour a relative parity, Float32Arrays included.
- The fake Tone (fakeAudio.ts) has `Follower`, `WaveShaper` (its curve computed as Tone's
  `setMap`), a `PeriodicWave` from the raw context, an Oscillator's `_oscillator` once started,
  and params as a connection's end (`<node>.<param>`).
- Sabotage: the meter read without a key (235), the 0.001 threshold (5), a preset forgetting the
  wave (3) caught. A story ends at a thrown frame, so "let go of again next frame" can't be
  recorded; mirrored as the TS does it.
- Neither is in a shipped flow: no flow count change.

## 2026-12-18 (evening): Physics World and Body; 325 node types, 63 flows (branch `rust-rework`)

- **Physics** (`native/crates/latch-physics`): Physics World and Physics Body on the `rapier3d`
  crate natively, the same Rapier as the app's rapier.js (0.21.0 = rapier3d 0.36.0 at b716d375),
  and **bit-exact** with it, not within a tolerance. A spike first (600 steps of every shape,
  CCD, a stack, a trimesh ramp, a kinematic body, dt changes, an impulse, gravity changed, a
  collider removed; every body state, event and force compared) found the recipe: the compat
  build's features, glam `scalar-math` + `libm`, simba `libm_force`, hashbrown 0.17.1, and Rapier
  and parry compiled without debug assertions or overflow checks (workspace `Cargo.toml`, as the
  wasm's release build). Details in N9 §3.4.
- The ports follow the TS executors step for step: the world's fixed 1/60 s step with at most 4
  a frame, Speed, the gravity key and `wakeAll`, the floor slab; a body's shapes fitted from the
  object's meshes (box, ball, hull, mesh; a hull or mesh Rapier can't make falls back to a box
  with the note), moves, mass, bounce, friction, drags, upright, fast (CCD), push, reset, the
  contact events and the largest contact force, the shape rebuilt when the object's geometry or
  scale changes, and the body let go of on a world change, Stop and delete.
- Worlds on a wire are `handle:physics#n`, numbered per flow in the order made, and the recorder
  numbers them so too (`ThreeIds.world`). Rapier's own clock reads (its profiler) are left out
  of recordings. Both nodes' `node.vectors.ts` `prepare` Rapier, so recordings start loaded.
- New flows: physics-shapes (every shape and mode, gravity, speed slow/paused/fast, the floor
  off/on/moved, a group's meshes, nothing to fit), physics-edits (world resets, a body with no
  world or object, a body moved to another object, one deleted, restart), physics-sleep (bodies
  asleep, the floor moved up and away, a push and a reset on sleeping bodies). The gallery's
  physics-drop is native.
- Checks: grid 3087 + 2118 frames exact; physics-shapes, -edits, -sleep and physics-drop: no
  physics value inexact (the within-tolerance values are upstream: LFO, the orbit camera, the
  default material colour's 4 ulps). Sabotage, batched: the gravity `wakeAll` (75 differ), the
  4-step cap (2685), the largest force (124) caught; the floor's `wakeAll` isn't observable
  (Rapier wakes bodies a moved collider touches or leaves), mirrored anyway.
- The two nodes' own unit tests skip recording (`skipFile`): they run the world and its bodies
  as separate nodes, each its own case, and a body's case alone has no world to replay against.
- `LATCH_FLOWS_DEBUG=<flow>` on the flows replay prints where each within-tolerance value differs.
- Gap: a Body deleted by an edit restores its object's pose only through the next writer of it
  natively (`Physics::gc` has no `Three`); every shipped flow has a Transform 3D upstream.
- Next, none waiting on a call: text-3d, particles-3d, splat-3d, points-3d, bellows-workstation,
  audio-duck, wavetable, gltf.

## 2026-12-18 (afternoon): Pick 3D; 323 node types, 62 flows (branch `rust-rework`)

- **Pick 3D** (`latch-gfx/src/pick3d.rs`, `latch_core::three::pick`): three r187's raycast
  natively, step for step: the camera's ray (its projection rebuilt from its props and inverted),
  world matrices, the Mesh, InstancedMesh, Line, LineLoop, LineSegments and Points raycasts with
  their bounding-sphere early outs, and the watertight triangle test over Float32 vertices built
  as three's generators build them (Box, Plane, Sphere, Cylinder, Cone, Torus, Lathe, Octahedron,
  Tetrahedron, and `applyMatrix4` after), or read from a line's buffer. What pick-3d would throw
  away (hidden, `noPick`, helpers) is skipped before the cast, which picks the same. A tube, text
  or a loaded model's geometry is an error natively for now. point-at-it-3d is native.
- **App fix, for main too:** Instances 3D left its InstancedMesh's bounding sphere as first
  measured, so once its copies moved Pick 3D tested where they had been. It now clears it after
  each update (regression test in its node.test.ts).
- New grid kinds (tests/helpers/grid3d.ts): `shapes3d` (one of each geometry, named, plus a hidden
  plane, a `noPick` group, a helper, a box with a material per face), `ortho3d` and `filmcam3d`
  (zoomed, film offset).
- Checks: pick-3d 966 frames exact, every kind of object hit; point-at-it-3d 6591 outputs exact
  and 9 within tolerance (upstream sin/cos), none differ. The flow's Pointer sits at (0, 0) with
  no mouse, so no frame of it hits: the grid is what checks hits. Sabotage: Dice's per-face
  materials read as one (7 frames caught).
- Next, none waiting on a call: particles-3d, text-3d, splat-3d, physics (Rapier is Rust: worth a
  spike on whether its native build replays the wasm one exactly), bellows-workstation, gltf.

## 2026-12-18 (midday): Environment 3D; 322 node types, 61 flows (branch `rust-rework`)

- **Environment 3D** (`latch-gfx/src/environment3d.rs` reads the controls;
  `latch_core::three::environment` is the app's `EnvironmentState`): the studio, the sky (its
  rebuild throttled to one per 100 ms and keyed on rounded values) and an HDRI, put on the scene as
  its environment and background with the gain the sky takes, the two flags Scene 3D reads, and
  the sky's sun (a shadow-casting directional light, warmer and weaker low, off below -2°). The
  state lives in `Three` by node, in the order made, so the `3d` lifecycle lets go of it on Stop
  and delete, as the node's `defineNodeState` does. day-goes-by is native.
- **The PMREM is the host's:** `Gfx::three_environment` (made from three's RoomEnvironment, its
  Sky's uniforms or a loaded HDRI, with its size and planes) and `three_environment_free`. The
  scene's environment is a `CubeTexture` as r187's generator makes it (`PMREMTexture` in
  defaults.json, written from three by threeDefaults.test.ts). The recorders' `PMREMGenerator` is
  three's own, its target made by three's `_allocateTarget`, its passes logged as one `threeEnv`
  call (`threeEnvFree` when let go of).
- **An HDRI is the host's load,** recorded at `HDRLoader.loadAsync` (`hdrLoad`, answered by a
  story's `hdrLoaded: [m, width, height]` or `hdrFailed: [m, message]`; `hdrFree` when its texture
  is disposed). The raw fetch path wasn't usable: three's FileLoader fetches a `Request`, which
  happy-dom resolves differently from Chrome. A load the node moved on from is disposed as it
  lands, as the app's token check does; one let go of with its node too (`three_hdr_forget`). The
  RGBE parse is the GPU host's, to check apart against three's HDRLoader when it's written; a host
  without one fails the load.
- Net stories take `$grid3d` objects now (`tests/helpers/grid3d.ts`, shared with the grid).
- Checks: environment-3d 2085 frames exact (grid and net); day-goes-by 8966 outputs exact and 34
  within tolerance (upstream of it), none differ. Sabotage, one at a time: the throttle at 50 ms,
  a stale HDRI not freed, the dispose order, a texture background left on, the sun left on below
  the horizon. All caught.
- Next, none waiting on a call: pick-3d (point-at-it-3d), particles-3d (spark-fountain-3d),
  text-3d (title-3d), splat-3d (splat-galaxy), physics (physics-drop), bellows-workstation
  (seed-band), gltf-loader with clip-player (animated-model-3d).

## 2026-12-18 (late morning): Looper and Audio Code; worklets land after the frame; 321 node types, 60 flows (branch `rust-rework`)

- **Looper** (`audio/looper.rs`): the node's logic (`nextAction`, the bar clock measured from a
  Metronome's Bar, presses kept while it starts, the mode tracked across presses in one frame) on
  the host's worklet: commands go out through `Net::audio_post`, and the worklet's reports
  (`{ mode, len, pos }`) come back through `Net::audio_received`. loop-station is native.
- **Audio Code** (`audio/audio_code.rs`): the code sent when it changes (`''` while
  `_codeDisabled`), P1–P4 set only when they change, the processor's errors read back the same
  way. The user's `process()` is the host's to run: the browser runs it in V8. A native audio
  host would run it in its own engine, and its error messages may read differently. Which engine
  is still his call (decision 9: QuickJS with a frame-time budget, or browser-only). The node's
  logic is native either way.
  crushed-strings is native. `CODE_DISABLED_MESSAGE` moved to `latch_core::trust`, beside the
  key; latch-code re-exports both.
- **The fake's worklets** (`tests/helpers/fakeAudio.ts`): a Looper's worklet runs its processor
  by render quantum as the clock moves on; Audio Code's compiles what it's sent and runs it on
  silence every quantum. Each worklet's replies are recorded as `workletPost` events before the
  frame, and the replay hands them back instead of running a looper or the user's code itself.
  Messages to a worklet are logged as `audioPost` (the tap's `'stop'` too, formerly an
  `audioCall`), and every worklet's `audioNew` names its processor and options.
- **Worklets land after the frame.** The fake's `addModule` resolved at once, so in a flow a
  worklet landed wherever the next bellows node's settle ran: Looper's came after the Mixer's
  nodes and before Audio Output's. Chrome loads a blob module in a later task, so LATCH's own
  modules (the `text/javascript` blobs of `services/audio/worklets.ts`; bellows' are
  `application/javascript` and load at once as before) now wait until the harness lands them
  (`landWorkletModules`): after the node in the stories, and after `executeFrame` in the flows.
  Natively, `Node::after_frame` (new) makes them. The engine calls it on every node in run order
  once the frame is over; the replay calls it right after the node's run. The tap's analysers
  moved onto it too. One known gap: two worklet kinds interleaved in run order land grouped by
  module in the app (a tap, a Looper, a tap: both taps first) but in run order natively. No
  shipped flow does that.
- **App fix, for main too:** Looper and Audio Code had the tap's hang: a number or string left on
  the audio input went to `Tone.connect` and later to `Tone.disconnect`'s endless walk.
  `isAudioSource` now lives in `services/audio/worklets.ts`, and all three take the raw input.
- **App fix, for main too:** Phone Motion's first shake was dropped in a page's first 400 ms
  (`lastShake` started at 0, against `performance.now()`). It starts at `-Infinity` now. CI
  caught it: a freshly spawned test worker can be under 400 ms old.
- Checks: looper 1777 frames and audio-code 2272 replay exactly; loop-station 8400 outputs and
  crushed-strings 5393 exact (7 within tolerance, upstream). Sabotage, batched: the mode after a
  Record press (net-0 frame 33), the tempo-change threshold (net-1 frame 41), params set when
  unchanged (every grid case), and reports taken after the code is sent (net-0 frame 25, the
  frame an edit lands with a throw's report). All caught. Their unit tests mock the engines, so
  they're left out of the recordings (`skipFile`).
- Left in audio for flows: none. MediaPipe is browser-only (decision 8, taken 2026-12-16), so
  the census's mediapipe-audio +4 can't be had. Flows one or two ports from native, none waiting
  on a call: day-goes-by (environment-3d), spark-fountain-3d (particles-3d), point-at-it-3d
  (pick-3d: three's raycast over exact Float32 buffers), title-3d (text-3d: opentype's outlines
  and ExtrudeGeometry; three.c has Shape, Earcut and ExtrudeGeometry; not recorded yet, no font
  loads under vitest), physics-drop (physics-world and -body, on Rapier), animated-model-3d
  (gltf-loader, clip-player), splat-galaxy (splat-3d), seed-band (bellows-workstation).

## 2026-12-18 (morning): Pitch Detect and the audio tap's analysers; 319 node types, 58 flows (branch `rust-rework`)

- **Pitch Detect** (`audio/pitch.rs`): McLeod's NSDF as the app has it (32-bit centred samples and
  correlations, 64-bit energies), the 0.15 s hold and the raw `minFreq`/`maxFreq` coerced where
  used. Its state lives in `Audio` (it's `pitchState` in shared.ts), let go of between the SVF
  filters and the EQs on Stop and on removal, as `cleanupAudio`/`gcAudioState` order them.
- **Loudness, Key Detect, Audio Features** (`audio/tap.rs`, `audio/analysis.rs`): the tap
  (`services/audio/tap.ts`) and bellowsjs's analysers ported (radix-2 and real FFTs, the 4×
  half-band oversampler for true peak, BS.1770 K-weighting and gating, chroma and
  Krumhansl-Kessler key, spectral flux onsets, centroid/flatness/rolloff, MFCC). The host posts a
  tap its blocks (`Net::audio_blocks`, 1024 frames, left and right). All of it replays exactly but
  seven Loudness frames, 2 ulps off through `log10`. The app makes a tap after the frame that asks;
  natively it's made in that frame and used from the next, and the first call reads
  `performance.now()` as `ensureTapped`'s retry check does. pattern-garden is native.
- **The fake's taps** (`tests/helpers/fakeAudio.ts`): Tone's context gains `createAudioWorkletNode`,
  and as the clock moves on each tap is posted every block finished while something fed it: a
  `saw:<f>[+<f>…]` source plays sawtooths (summed, 0.5 high), `silence…` nothing, any other source
  noise seeded by source and block. An analyser's waveform fed only by `saw:` sources reads them by
  the clock, which is how Pitch Detect hears notes. `Tone.disconnect` is faked too (Tone's own
  loops for ever on a fake node), the grid now moves the fake's audio clock to each frame's time
  (the replay always did), and a script's blob URL (a worklet module) is `blob:script/<n>`,
  unlogged, so it doesn't shift the file nodes' `blob:latch/<n>`. The tap nodes' executors are
  settled within the frame in both the grid and the stories, as bellows' are. Their unit tests
  feed a tap mock of their own (`fakeTap.ts`), so they're left out of the recordings
  (`skipFile`); the stories are what the replay checks.
- **App fix, for main too:** the tap hung the tab. `setSource` handed whatever was on the input to
  `Tone.connect`, which threw for a number or string; then on the next change, or on Stop,
  `Tone.disconnect` walked that value's `.output` for ever. `setSource` now takes the raw input
  and treats anything without a `connect` method as nothing. (pcmCapture's `Tone.disconnect` is
  safe: its `Tone.connect` throws first, before there is a teardown to run.)
- **Dates:** the entries from "the first ten audio nodes" on were dated a day ahead; they now carry
  their commits' dates and times.
- Left in audio for flows: looper and audio-code (one flow each); then audio-duck, wavetable,
  audio-player, audio-to-midi and the bellows voices.

## 2026-12-18 (07:00): Group, Spot Light, Lathe and Line 3D; 315 node types, 57 flows (branch `rust-rework`)

- **Group 3D** (`three3d.rs`): `Three::clone_object` is three's `copy` with children (every field
  the description writes is one `Object3D`/`Mesh`/`Light`/`LightShadow.copy` copies; `userData`
  through JSON), `free_tree` lets a copy go. Copies are made again when what's given changes (by
  object, in order) and kept in step each frame as TS does (place, visibility, a mesh's geometry
  and material, a light's colour, intensity and shadow switch). No object is "live" natively yet
  (splat and depth mesh would be held, not copied). comet-dodge is native.
- **Spot Light 3D**; **Lathe 3D** and **Line 3D** (`shapes3d.rs`, with `parsePoints`). A tube and a
  lathe are described by their parameters (a tube's curve by its class), so the tube keeps its
  points in a `curve` prop the description skips, for the GPU draw. A thin smooth line is three's
  centripetal Catmull-Rom (`Math.pow`, hashed on the 2^-20 grid, so no ulp shows). vase-and-ring-3d
  is native.
- The grid's 3D sentinels: `object3d:2` (another of a kind), `group3d` (a Group of a mesh and a
  light), a list of them, and `set` (the case's object changed before a frame, as an upstream node
  would), which is how Group 3D's light copies are seen following their source.
- `defaults.json` has LatheGeometry and TubeGeometry.

## 2026-12-18 (06:30): Bellows Tuning; 311 node types, 55 flows (branch `rust-rework`)

- **Bellows Tuning** (`audio/tuning.rs`): bellowsjs's `Tuning` (12-TET, n-EDO, just intonation on
  a root, Scala `.scl` with its every refusal message), applied to the kernel's instruments
  through `bellows::Manager` (`tuning_unapplied`, `apply_tuning`, per kernel generation, so Stop
  and Play tunes the new kernel; a dead tuning node's instruments go back to 12-TET). Its cents
  are held to `Relative(1e-12)`: they are the log of a ratio near 1, where a last-bit difference
  in `Math.pow` comes out a hundred ulps on. rule-110-garden is native.
- **A story can run another node first** (`before: { node, controls }` on a `net` step): it's
  recorded as the frame's companion, as a CONDUYT Board was, but only a Board's output is wired
  in. Bellows Instrument has a story played through a Bellows Tuning (19-EDO, JI on D, a Scala
  file, 12-TET at 432, Stop and Play, then the tuning gone).

## 2026-12-18 (06:00): the Tone wrappers and Note Pattern; 310 node types (branch `rust-rework`)

- **Gain, Filter, Audio Distortion, Audio Bitcrusher, Audio Compressor, Parametric EQ**
  (`audio/effects.rs`, one `insert` helper: made once, knobs written in order, then
  `connectEffectInput`) and **Oscillator, Envelope, Envelope (visual)** (`audio/tone.rs`). The
  fake has Tone's `Filter`, `Oscillator`, `Distortion`, `BitCrusher`, `Compressor` (its
  `reduction` a dB reading) and `AmplitudeEnvelope` (triggers logged, its `value` a reading that
  is noise fed or not). The EQ's bands live in the shared `Audio` state, disposed after
  `audioNodes` as `disposeAllAudioNodes` and `gcAudioState` do.
- **Vectors record object identity now** (`same` on a frame: `inputs.<port>` / `controls.<id>`
  that are the very object the last frame had). The grid's frames share their input objects, so
  TS's `setParam` (`Object.is`) skipped writing a wired array again while native, decoding each
  frame anew, wrote it; the replay now reuses the last frame's value for those.
- **SVF Filter** (four filters side by side, an optional drive rewired in and out; its state in
  `Audio`, disposed before the EQs as in TS) and **Note Pattern** (`audio/pattern.rs`: the
  mini-notation parser read in UTF-16 code units, so its error columns match; `?` draws only for
  marked notes; the cycle's events cached per parse). Its sequences cover every refusal message.
- envelope-visual's node.test.ts mocks the shared executor: it skips recording now (`skipFile`).
- bellowsBoot.test.ts's `settle()` waits on the dynamic import itself (`vi.dynamicImportSettled`):
  ten timer ticks lost the race to the first, cold `import('bellowsjs')` when the whole suite ran, so
  its first two tests failed in full runs only.
- Exact: gain 346, filter 867, svf-filter 838, oscillator 568, distortion 786, bitcrusher 785,
  compressor 931, parametric-eq 506, envelope 382 (and visual), note-pattern 1130. No new flow:
  what they sit in waits on mediapipe-audio and the like; seed-band now waits only on
  bellows-workstation.

## 2026-12-18 (05:15): Equalizer and the Tone graph nodes; 54 flows (branch `rust-rework`)

- **Equalizer** shares the Oscilloscope's analyser (`debug/mod.rs` `Analyser`): an FFT(1024)
  read through the host, its `_fft_data` for its own view. Debug is all native.
- **Audio Delay, Reverb, Audio Noise, Panner 3D, Mixer** (`audio/tone.rs`). The fake has Tone's
  `FeedbackDelay`, `Reverb`, `Noise`, `Panner3D` and `PanVol` now, each logged with what it was
  made with; a `Meter` with `normalRange` reads gain (b/256). Values go to the host as given
  (`Net::audio_set` takes a `Value`: a wired `'0.5'` delay time stays a string), and the shared
  `Knobs` keep a node's params as last written (`setParam`, `Object.is`) and its properties as set
  (`!==`: a NaN decay is set every frame, as in TS). A source's `start()`/`stop()` logs
  `audioCall`. Noise and the mixer take Ulps(4) for `Math.log10`.
- **Flows: fetches never settle now** (flows.test.ts stubs `fetch`, as pictures already were).
  happy-dom's own went to the network, or failed at once for the site's files
  (`/samples/pentatonic-loop.mid` on localhost:3000), while the replay never answers one;
  midi-file-song showed it once Mixer finished the flow. Every flow still replays exact.
- 299 node types, 54 of 107 flows (see-your-voice, midi-file-song, melody-synth, orbiting-sound).
  Exact: audio-delay 1391, reverb 443, audio-noise 407, panner-3d 1529, mixer 1544, equalizer 242.
- Next: the other Tone wrappers (gain, filter, oscillator, envelope, distortion, bitcrusher,
  compressor, parametric-eq, svf-filter, audio-duck) on the same pattern.

## 2026-12-18 (04:30): Audio Input, Beat Detect, the Oscilloscope's audio; 50 flows (branch `rust-rework`)

- **Audio Input** (`audio/input.rs`): the host's microphone through `Net::mic_live`,
  `mic_request` and `mic_source`. The fake's `audioManager` now has one (fakeAudio.ts): a request
  closes the open `UserMedia`, makes a new one and opens it, refused when a story says
  (`{ micRefuse: 'NotAllowedError' }`, logged in `micOpen`), else granted. Before this every
  recording refused it (the real manager was never initialized under the fake). The page-wide
  3-second retry wait (`micFailedAt`) lives in the shared `Audio` state, which Stop leaves alone.
  Its stories put the refusal last: `micFailedAt` is module state in TS and would carry into a
  later story. **net.test.ts now passes a step's `dateNow` to `runNode`**: it was dropped before,
  so net stories always read the real clock.
- **Beat Detect** shares the analyser's FFT path (`feed`); its state lives in the node (TS clears
  `beatState` on Stop and on delete, as `dispose` does). **Oscilloscope** now takes audio: an opaque
  audio handle is an audio node (the old check looked for an object with `connect`), read through a
  fake `Tone.Waveform` (amplitude, b/128 − 1; silence 0; the replay net keys the reading on the
  node's kind).
- `coverage.test.ts` also prints the flows short of one or two ports. The non-ML singles now:
  equalizer (see-your-voice), mixer (midi-file-song), text-3d, environment-3d, particles-3d,
  pick-3d, group-3d, splat-3d; CV pairs (cv-blur + cv-threshold, cv-grayscale + cv-corners,
  cv-canny + cv-contours), audio-delay + reverb, lathe-3d + line-3d, physics-world + body.
- 293 node types, 50 of 107 flows. Exact: audio-input 59, beat-detect 307, oscilloscope 396.

## 2026-12-18 (04:00): Audio Analyzer; 48 flows (branch `rust-rework`)

- **Audio Analyzer** (`audio/analyzer.rs`): Tone's `FFT` and `Meter` are host nodes now
  (`audio_new("FFT", 256)`, `"Meter"`) read through a new `Net::audio_read` (logged
  `audioRead`), with `Net::audio_sample_rate` for the bin width. The fake's readings
  (fakeAudio.ts `read`, the replay net's twin) are noise seeded by the node, **what feeds it** (both
  sides now track connections) and the read's count; a node fed only by `silence…` story sources
  reads −∞, which is how the stories reach the follower's −100 dB floor. 309 frames exact.
  `performance.now()` is read only after the reads succeed, as in TS: the replay counts clock reads,
  so reading it early fails on the inputs that throw.
- The replay net's 3D draw now gives its texture (`three-<n>`) the draw's size, as fakeThree.ts's
  `named` does; without it an effect fed by Render 3D saw no texture (frutiger-aero's Blur).
- sound-city and frutiger-aero replay whole: 291 node types, 48 of 107 flows.
- **Sabotage is now occasional, not per port** (his call, 2026-12-18): the exact replay proves a
  port; branch-aimed stories plus a look at the recording check coverage; a few batched
  sabotages only where state across frames makes coverage doubtful.

## 2026-12-18 (03:15): Synth and Poly Voice; 46 flows (branch `rust-rework`)

- **Synth** is a voice on bellows' shared kernel as Bellows Instrument is: its knobs become the
  voice's config (`params::synth_voice_config`, `synthVoiceConfig` line by line: a preset with its
  dials, or Sine, Moog, Pad or Pluck shaped on an engine). **Poly Voice** plays a chord on one
  voice (`readNotes`, the manager's `set_poly_gate`). The three share one run (`run_voice`).
  Every recorded frame matches; 20 sabotages caught (one equivalent: a null instrument is the
  sine either way).
- Both are bellows kernel nodes: out of the generated grid (`KERNEL_NODES`, each case would need
  its own bellowsjs) and given a fresh bellowsjs per story and flow (`AUDIO_NODES` in net.test.ts
  and flows.test.ts), so their stories take them through odd values. **A new bellows node needs
  adding to all three lists**, or it records no kernel calls at all.
- year-of-weather, stream-deck-synth, keyboard-synth and bellows-progression replay whole: 290
  node types, 46 of 107 flows. Next by the census: audio-analyzer (+2), which needs the host's
  analysis readings (`Tone.FFT`, `Tone.Meter`) faked and on the `Net`.

## 2026-12-18 (small hours): seventeen 3D nodes build their scenes natively; 42 flows (branch `rust-rework`)

N9 step 3 (`plans/N9_3D_2026-12-18.md`). A three.js object on a wire is natively
`Opaque("three#<n>")`, a handle into `latch_core::three::Three` in the shared state: each object a
kind and a bag of what the description writes, started from `three/defaults.json` (written from
three.js by `tests/unit/vectors/threeDefaults.test.ts`, which fails when three changes them), with
r187's math (`three/math.rs`) and `Color` (`three/color.rs`) ported line by line. The replay loads
`$three` inputs into the store and describes outputs and draws as threeDescribe.ts does.

- **Native now (16):** scene-3d, camera-3d, render-3d, transform-3d, box/sphere/plane/cylinder/
  torus-3d, material-3d, ambient/directional/point-light-3d, instances-3d, point-stream-3d,
  collide-3d. Every frame matches (colours within 1 ulp, the sRGB `pow`); 62 sabotages
  caught (one, Instances 3D's colours starting white, the grid can't reach). 287 node types, 41 of 107 flows (spinning-torus-3d, firefly-bokeh,
  3d-scene-studio, warp-tunnel are new: their scenes build natively, the pixels wait on the GPU
  host's draw, the next step).
- **Long float arrays hash on a grid of 2^-20** (threeDescribe.ts `gridded`, native
  `f32_numbers`): V8's `Math.sin`/`cos` aren't libm's, and an instance matrix element cancelling
  to ~1e-17 differed in its float32 bytes. Short arrays are still written out and compared in ulps.
- **Render 3D's post effects** are ported as a description: the recorders fake `PostFx`, so an
  effects draw is logged with its passes (`passPlan`) and each one's settings as `PostFx` sets
  them; natively `ThreeDraw::effects`. The pixels wait on the GPU host with the rest.
- **Whole flows replay:** 3d-scene-studio, spinning-torus-3d, warp-tunnel and firefly-bokeh, 600
  frames each. flows.test.ts now fakes three's renderer and `PostFx` as the grid does, leaves
  three's uuid `Math.random` draws out (`fromThreeUuid`) and numbers three.js objects per flow
  (`freshThreeIds`); flows.rs describes them with one `Ids` per flow (`Engine::shared`).
- **Recorder:** a canvas holding a texture (a readback, or Render 3D's whole-canvas copy) is
  written as that texture (`copyOf`), and Main Output's texture of it follows the draw it holds; `WebGLTexture` is stubbed in the grid (happy-dom has none, and
  the 3D nodes test it before a canvas); 17 test files that mock the 3D renderer now
  `skipFile()` (their stub runs were being recorded and replayed as the app's).
- **Heightfield 3D** (after 08bbec1e): its PlaneGeometry turned to lie flat is described with
  what was applied to it (`applied`: threeDescribe.ts watches `applyMatrix4`, which `rotateX`
  and `translate` go through), so no native node builds vertices. neon-hills-3d replays whole:
  288 node types, 42 flows.
- **Leaks:** the replay now stops each case and fails if a node's own three.js objects are still
  in the store (only what the recording gave it may stay): Stop frees all `dispose3DNode` does.
- **CI:** threeDefaults.test.ts compares within 4 ulps, field by field: three's default colours
  go through `Math.pow`, which differs by an ulp between macOS and Linux (08bbec1e's CI failed
  there only).
- **Bugs of the app's found, left out of the grid** (`GRID_OMIT`): sphere/cylinder/torus segments
  have no maximum (1e21 runs the tab out of memory); Instances 3D's two colours are module-level,
  so an unreadable colour shows whichever any Instances 3D set last.
- **Next:** the GPU host's `three_render` (the store's scene into three.c: MSAA 4, alpha, PCF,
  sRGB, instancing, the instance glow), so these flows draw; then the single-node 3D flows
  (environment, text, particles, heightfield, pick, splat) and group-3d.

## 2026-12-17 (22:00): three.c draws on LATCH's wgpu device (branch `rust-rework`)

N9 steps 1 and 2 (`plans/N9_3D_2026-12-18.md`). New crate `native/crates/latch-three`; with its
`gpu` feature it builds three.c (submodule from `virgilvox/three.c`, at upstream's v0.187.85) and
QuickJS (submodule, quickjs-ng 0.17.0). Run `git submodule update --init` after a pull.

- **One device.** wgpu-native couldn't share latch-gfx's device (it tracks wgpu 29, and wgpu 31
  hides its core types), so `latch_three::webgpu` implements the `webgpu.h` three.c calls in
  Rust on the `wgpu` crate: 66 functions, handles around `wgpu` objects. `DeviceHandle` hands
  latch-gfx's device and queue to three.c.
- **The runtime builder is in.** A material state three.c's tables lack is captured on first use
  from three.js r187 itself, in QuickJS, from `native/third_party/three-0.187.0` (the app's own
  three build files, vendored). The clearcoat scene needed it.
- **Checked** (`cargo test -p latch-three --features gpu`, references in `latch-three/refs/`
  made in Chrome from `node_modules/three`): three scenes match r187's WebGPURenderer to within 1
  on every pixel. Against the classic WebGLRenderer (the app's) the box matches; shadows and
  points differ where three.js's own two renderers do (clear colour under tone mapping, PCF edges,
  and points: the node renderer draws them 1 pixel wide). Sized points are a fork addition for
  points-3d.
- **Not upstream material:** a built state staying on `t3_renderer_generated_missing` looked like
  a bug but is by design (three.c's `test_project_table.c` checks for it); `info.skipped` is the
  check for dropped draws.

- **CI caught a platform difference** (run 50224920246, both Linux jobs): V8's `Math.pow` is the
  platform's libm, so bellows-instrument's note 63 sends 311.1269837220809 Hz on Linux and
  311.12698372208087 on macOS (and natively). The ten audio nodes now allow 4 ulps, and the
  replay compares a node's network and kernel calls within its ulp allowance, as it does its
  outputs.

- **N9 step 3, the recorders' half** (b8ed4cf4): three.js objects on a wire are written as
  `$three` descriptions (`tests/helpers/threeDescribe.ts`), the WebGLRenderer is faked
  (`fakeThree.ts`, its draws logged as `threeRender`), and the grid gives 3D ports fresh objects
  of their kind. A trial recording of five 3D nodes: no opaque cases but render-3d's canvas
  output (open, in the plan), no errors, no draws.
- **CI** now builds and links `latch-three --features gpu` on Linux (e5409bfd; it links, and
  the runners have no GPU adapter, not even llvmpipe, so the render test skips there).

Next: the native scene store (`Opaque("three#<n>")` handles, design in N9 §3), then scene-3d,
camera-3d, transform-3d and the primitives, then render-3d through three.c.

## 2026-12-17 (21:30): the first ten audio nodes native, and the 3D plan (branch `rust-rework`)

N6 steps 3 and 4 (`plans/N6_AUDIO_2026-12-17.md`): 271 of 408 nodes, 37 of 107 shipped flows.

- **The fake audio.** `tests/helpers/fakeAudio.ts` stands in for Tone's few pieces, the master and
  Web Audio around the real bellowsjs main thread, and logs the graph (`audioNew`, `audioConnect`,
  `audioDisconnect`, `audioSet`, `audioDispose`) and every kernel message. net.test.ts, the grid
  and flows.test.ts use it; each story and flow imports a fresh bellowsjs (`?story=N`), since a
  page's boot count and interned names live in its module.
- **Native.** `latch-nodes-pure/src/audio/`: `defs.rs` (bellows' tables from
  `native/defs/bellows.json`), `params.rs` (engineParams' and fxParams' pure half), `bellows.rs`
  (bellowsjs's main thread with bellowsManager and fxManager, one `Manager`), `mod.rs` (the
  shared audio state and the ten nodes). `Net` gained the audio calls; `Ctx::output_wired` tells
  bellows-instrument whether its audio is wired (its own port, or the master).
- **Checked:** all ten replay exactly, audio-output's 137 grid frames too; the grid leaves the
  nine kernel nodes to their stories (a grid case is a fresh page, and each would need its own
  bellowsjs). The six flows replay 600 frames each. Sabotage: 35 of 37 caught, two equivalent.
- **Found on the way:** `centsAt` reads a 12-entry table, so a note whose scale degree falls off it
  sounds NaN Hz; the native port does the same now. audio-output makes and sets its gain before
  it throws on a wire that isn't audio.
- **3D (decision 3, his word 2026-12-18):** three.c, from a fork at `virgilvox/three.c` with what
  LATCH needs added and each addition offered upstream as a PR. Plan and coverage in
  `plans/N9_3D_2026-12-18.md`; next is the spike for one GPU device shared by three.c and
  latch-gfx.

Next: N9's device spike, then the 3D batch (28 flows wait on scene, camera and render); N6's
synth, poly-voice, mixer and bellows-speak; cpal playback (step 5).

## 2026-12-17 (late night): `latch-audio`, bellows' kernel native and sample-exact (branch `rust-rework`)

N6 step 2 (`plans/N6_AUDIO_2026-12-17.md`). bellows' C++ is a submodule at `v1.0.0`
(`native/third_party/bellowsjs`; `git submodule update --init` after a pull, and CI's native jobs
check it out). The new crate `native/crates/latch-audio` builds it with `cc` as the WebAssembly
module is built (double, `-O2`, `-fno-builtin-pow`, `-ffp-contract=off`, its math renamed to
`bw_m_*` by `include/math.h` and answered by Rust's `libm` in `src/libm.rs`), and drives it with a
Rust port of bellowsjs's glue (`src/kernel.rs`, after `wasm-kernel.gen.ts`): every
`KernelMessage` (`src/message.rs` parses them from recorded values) makes the calls the glue makes,
in its order, with its ids, name tables, clamps and errors; direct inputs are the one foreign unit.

- **The check.** `tests/unit/vectors/audioKernel.test.ts` (runs with `LATCH_VECTORS`) renders 49
  message scores through the app's worklet script on its `bellows.wasm` in Node and writes
  `<vectors>/_audio` (16 MB, gitignored with the rest). `cargo test -p latch-audio` renders them
  natively: 9,940 of 9,940 blocks bit for bit, direct outputs included, errors in the same
  blocks. `LATCH_AUDIO_SCORES=a,b` narrows it.
- **One kernel at a time.** The module's name tables are globals, so natively a second kernel
  waits for the first to drop, and each new one clears the entries earlier ones bound
  (`tests/gate.rs`: six on threads play what they play alone).
- **Sabotages:** 16 of 26 caught; the survivors are platform-equivalent libm calls (Apple's libm
  agrees with musl's on these inputs; CI's Linux x86 and arm64 runs are the real test of those)
  and two code-equivalent ones, listed in the plan.

Next, N6 step 3: the recorders' fake Web Audio and Tone around the real bellowsjs main thread,
logging kernel messages and the graph; then the bellows main-thread API, `bellowsManager`,
`engineParams`, `fxManager`, and bellows-instrument, bellows-reverb, audio-output (first-sound and
four more flows).

## 2026-12-17 (night, later): the app on bellowsjs 1.0.0, N6's first step (branch `rust-rework`)

bellowsjs 1.0.0 and bellows-voice 0.9.0 in the app on this branch, as decided on 2026-12-16. 1.0.0
plays bellows' kernel as WebAssembly (bellows-embedded's C++ in double), the code the native
build will link. Checked: in Chrome 150 the app's kernel boots on it (`b.dsp === 'wasm'`, no
kernel errors); `vite build` emits the module; the whole suite passes; every native node replays
exactly on vectors re-recorded under 1.0.0 (the eight theory nodes, MIDI File Player and Recorder
use bellows' TypeScript, which 1.0.0 didn't change for them). Next: N6 step 2, `latch-audio` (the
C++ as a submodule at `v1.0.0`, the kernel glue, and the sample check). Plan:
`plans/N6_AUDIO_2026-12-17.md`.

## 2026-12-17 (night): File Open and Save File native, with `--pick`; 261 nodes (branch `rust-rework`)

Both file nodes run natively and replay exactly: File Open 174 frames (3 net stories and the
grid), Save File 411 (5 stories and the grid). 261 of 408 node files; flows unchanged at 31.

What it took:
- **A fake disk for the recorders** (tests/helpers/fakeFiles.ts, played back by
  native/crates/latch-nodes/tests/common/files.rs): browser-fs-access mocked in both vector
  suites, `showSaveFilePicker` present while a story says the browser saves in place, and the
  page's `blob:` URLs numbered (`blob:latch/<n>`). A story scripts the Open picker (`pick`), the
  files on disk (`disk`), saving in place (`inPlace`) and the Save picker (`savePick`); the calls
  are `fileOpen`, `fileRead` (a handle's `getFile()`), `savePick`, `fileWrite` (with the bytes),
  `saveFile` and `urlRevoke`.
- **Measured in Chrome 150:** a picked file's `text()` drops a BOM and puts one U+FFFD for each bad
  sequence (`ef bb bf 68 ff 69 e2 82` reads `h\ufffdi\ufffd`); happy-dom's keeps the BOM, so the fake's
  `text()` decodes as Chrome does. happy-dom's `File` also reads `Date.now()` for `lastModified`
  unless given one: the fake gives the file a time of its own.
- **Two runner fixes:** a story with `choose` was taken for a CONDUYT story (its node put in a flow
  with a board), whatever the node; the file nodes now settle their reads and writes in the frame
  (`settled`) without that. The Choose action now gets the frame's controls, as the node's face
  passes them, and the runner swallows a failing action (the app shows it on the button). File
  Open's `open` action runs on `choose` too. The grid now logs downloads (Save File's), which
  showed a leak between its cases: the Stop that ends a case made MIDI File Recorder write its
  take after an await, so the download landed in the next case's first frame. The grid lets a
  case's Stop finish before clearing the log (every node re-recorded; all replay exactly).
- **Natively** (`latch_nodes_pure::file_access`, the port of fileAccess.ts, kept by place across
  Stop and dropped by `gc_places`): the action is a press of its name, run before the frame; a
  Reload or a Save runs after the frame's outputs, so the new file, Saved or the error shows in
  the next frame, as the app's unawaited promise does. A node in no flow keeps nothing, so its
  Save writes `null` (the app's own quirk, recorded).
- **The host:** `--pick <node>=<path>` stands for the click at the node's first frame. File Open
  reads the file (bytes up to 64 MB) and gets a `blob:latch-files/<n>` URL its fetch answers until
  revoked. Save File's pick makes the file if it isn't there and writes it as Chrome does, into
  `<name>.crswap` then moved over it; a gone file is Chrome's `NotFoundError`. A Save File with
  no pick downloads (`--out`). A pick that can't be read says so on stderr.

Sabotages: the nodes 44, 43 caught (two after a story was fixed: Choose's name trimmed; one
redone that didn't build); 1 equivalent (a save named from the control, not the remembered
name: the node remembers it first every frame). The host 5, all caught by the new unit and CLI
tests (`picked_files_are_read_and_written_where_they_are`,
`picked_files_are_read_and_written_in_place`, `pick_names_a_node_and_a_file`).

Next: N6 (audio), route B, laid out in `plans/N6_AUDIO_2026-12-17.md`: the calls it needs were
taken on 2026-12-16 (bellowsjs 1.0.0 in the app on this branch, the C++ at `v1.0.0`). Measured:
route B's bellows-backed nodes complete 12 shipped flows; bellows-instrument, bellows-reverb and
audio-output alone complete 5. The recorders' seam is bellows' kernel messages, logged under the
real bellowsjs main thread, and the samples are checked apart (bellows.wasm in Node against the
native build).

## 2026-12-17 (later): MIDI File Player and Recorder native, with `--out` and library adds; 259 nodes (branch `rust-rework`)

Both MIDI file nodes run natively and replay exactly: the player 1431 frames (7 net stories and
the grid), the recorder 1716 (4 stories and the grid). 259 of 408 node files; flows unchanged at
31 (no shipped flow uses them; every flow-completing step left is a model, OpenCV, 3D or audio).

What it took:
- **bellows' MIDI file reader and writer, ported** (`latch_nodes_pure::bellows::midifile`, from
  bellowsjs 0.5.2's `src/io/midifile.ts`, its error messages word for word), and the app's
  `services/midi/midiFile.ts` (`latch_net::midi::song`: `buildSong`, `SongPlayer`, and
  `SongRecorder` as `Take`).
- **Fetch bodies are bytes natively** (`Fetched::Response { body: Vec<u8> }`; `body_text` decodes
  as `res.text()` does). The recorders' fake fetch has `arrayBuffer()`, and a story can answer
  with `bytes`.
- **The player:** songs kept by source (eight), one load per source shared by the nodes waiting
  on it; notes sent 120 ms ahead with their times; Stop releases what it sent just after the last
  queued send, on the last frame's clock (a dispose has no clock, so a Stop frame's
  `performance.now()` is the frame before's in the stories).
- **The recorder:** the app writes a take Stop ended after its frame, before the next (it
  `await`s bellows), so the file's calls are logged with the next frame and `done` fires there;
  natively the file is made at Stop and handed over at the start of the next frame, or at Stop of
  the flow. Measured by straddling a second: the name is Stop's time.
- **One app change:** `fileNameFor`'s default date is `new Date(Date.now())`, the same clock.
  `new Date()` reads nothing a recording sees, so a replay had no time for the name (NaN); now it
  reads the recorded `Date.now()`, and the grid's wall-clock names replay too.
- **The host:** `Net::save_file` is a download: `--out <dir>` (implies `--realtime`), the app's
  name made unique as Chrome makes it (`take (1).mid`); without it nothing is written and the run
  says so once. `Net::asset_add` writes `<id>.<ext>` into `--assets`, the id as the app makes them;
  without the folder it fails ("there's no asset library to add it to"), which the node shows.
  The recorders log `saveFile` and `assetAdd` with the bytes; a story's `assetRefuse` fails adds.
  A library add lands at once, as Store's writes do.

Sabotages: the player 39 (35 caught, 12 of them after the stories were fixed; 4 equivalent:
a fresh `tracks` array, the pump between frames, two tempos pushed at one tick, a velocity-0 note
on kept by the reader, all masked by the layers above). The recorder 36 (33 caught, 3 after the
stories were fixed; 3 equivalent: no Gate note-off at Stop (the held note ends at Stop's tick
anyway), a velocity of 0 (the writer makes it 1), Velocity's control (the node has none)). The
host's files 4, all caught by the new unit and CLI tests (`midi_file_player_plays_a_file_in_time`,
`midi_file_recorder_writes_its_take`, `out_must_be_a_folder`).

Cleanup, as he asked: the scratchpad's old checks (262 MB, mostly an ICU tree), both worktrees'
`node_modules/.vite` caches, and the dev server are gone; the target is cleaned after the commit.

Next: file-open and file-save need `--pick` (file-save writes in place to a chosen file; `--out`
is only its download fallback). Then N6.

## 2026-12-17: the audit of Webcam Snapshot and Texture to Data; Image Loader and `--assets` native; 257 nodes (branch `rust-rework`)

He asked for an audit first. An independent reviewer went through d31af3a5 (Webcam Snapshot) and
caa26e64 (Texture to Data) in its own worktree. Chrome 150 answered two of its questions on the
dev server; the other two need the camera bubble and are still open. What it found, and what
became of each:

1. **Live, the frame a camera opens in drew nothing.** `Net::frame` hands the renderer the
   cameras' frames at the start of a frame, before a node opens its camera, so Webcam's first
   texture and a still taken that frame were blank. **Fixed:** `LiveNet::camera_open` hands the
   first frame over as it opens (opening already waits for it). Checked with the real camera on
   webcam-kaleidoscope, one frame through `--png`: without the fix the Webcam texture has no
   picture to write; with it, frame 1 is the camera's first frame. It is dark: this camera's
   exposure settles within a second, and is lit by frame 60. The PNGs were deleted.
2. **The fake's `ImageData` wasn't Chrome's.** Measured: an `ImageData`'s only own property is
   `data` (enumerable, read-only); `width`, `height`, `colorSpace` and `pixelFormat` are getters
   on the prototype, so `JSON.stringify` gives `{"data":{…}}`, and Object Get (own properties
   only) finds no `width`. The fake had an own `width` and `height`; and natively every Texture
   to Data capture gave the same handle, so Changed saw no change where the browser has a new
   object. **Fixed:** fakeCanvas's `ImageData`
   has Chrome's shape, and each tag is new (`image-data-<k>-of#texture#<name>`, counted per
   canvas). Native counts the same way across the module's nodes until Stop (`Captures`, as the
   app's one canvas). Left: a native handle has no pixels, so an Object Get of `data` or JSON
   Stringify of one differs; no flow does that.
3. **The read cap was ours, not Chrome's.** Measured: Chrome reads 5000 × 4000 and 16384 × 16384
   (1 GiB). The 64 MiB "Out of memory at ImageData creation" refusal was ours. **Changed:** the
   cap is 1 GiB (the largest read measured to work), on both sides, and documented as ours; the
   stories' too-big camera and texture are now 20000 × 16000.
4. **Stop while Webcam Snapshot asks for the camera left it on** (app, also on `main`). The
   stream arrived after dispose, into state nothing held. **Fixed:** it's stopped if the state
   was let go. Webcam had the same leak, and two Webcam nodes starting at once leaked the first
   stream: `WebcamCapture` now counts `stop()`s and a stale start lets its camera go (and isn't
   reported as a failure, which had set the 3 s back-off after Stop). Tests for both fail on the
   old code.
5. **A device id that isn't a string** was ignored natively (the default camera opened).
   **Fixed:** it's a DOMString, as WebIDL converts it (`5` asks for "5"); Chrome refusing
   `{ exact: 5 }` is unmeasured (the bubble).
6. **A camera that ends** (unplugged) isn't noticed natively: its frames just stop. In the
   browser the track ends. Documented, not built.

Corrections to the last entry:
- "Captured on every beat": the beat in the frame the camera opened was blank (1 above).
- "Refused as Chrome refuses the arguments (a read too big)": the cap was ours (3 above).
- "A capture which throws after sizing the canvas leaves those sizes for the next read" wasn't
  shown: that grid sequence used `imageData`, which reads nothing. It uses `base64` now, and
  the sabotages that should catch it do.
- Texture to Data's sabotages were 21, not 17: 15 caught, 3 more once the stories were fixed
  (`stop: true` runs before its frame; the stop story tested nothing), and 3 equivalent. With
  the numbering: 24 tried, 21 caught, the same 3 equivalent.
- The reviewer saw `bundles.test.ts` fail in its worktree; the whole suite passes here (its
  symlinked node_modules).

**Image Loader** (`latch-gfx/src/image_loader.rs`), on the asset contract he accepted:
- The recorders' `<img>` is scripted (tests/helpers/fakeImage.ts). Setting `src` logs
  `['imgSrc', n, url, crossOrigin]`, with Cross Origin as Chrome reflects it (measured:
  'USE-Credentials' is 'use-credentials', anything else 'anonymous'). Stories script
  `imageLoad`/`imageFail`. An empty `src` fails before the next frame, as Chrome's does. The
  texture made from it is `gfxImage`.
- New host calls: `Net::image_load`/`image_loaded`/`image_cancel` (a `Picture`: its number and
  size) and `Gfx::image_texture`/`image_texture_free`/`picture_pixels`.
- The TypeScript's quirks are kept:
  - Reload counts `true` and positive numbers; 'go' isn't high.
  - A press while loading is lost.
  - A URL of `0` is no URL; `5` loads '5'.
  - An asset shown isn't asked for again until Reload.
  - A missing asset (or one the library answers with '') says "Asset not found" once.
  - A failed asset keeps the old texture, where a failed URL drops it.
  - An asset id of '' falls back to the URL.
- Five stories, 188 cases, 464 frames, all exact. 23 sabotages, all caught; 2 needed frames
  added (the library answering '', an empty URL after an error).
- **App bugs fixed:** a picture or asset arriving after Stop made a texture nothing frees; and a
  late asset load deleted the next run's pending entry, so it loaded twice. Tests fail on the
  old code.
- **Live (`--assets <dir>`, latch-net's `assets` module):**
  - A library id is `<id>.<ext>` in that folder, the desktop app's own layout. It answers a
    `blob:latch-assets/<k>` URL, the same one each time; ids with `/`, `\`, NUL or a leading dot
    are refused.
  - `data:` URLs decode as the Fetch standard says. Pictures from `http(s):` load on a thread.
    A `blob:` URL this host didn't hand out fails, as an expired one does.
  - Pictures decode with the `image` crate (PNG, JPEG, GIF's first frame, WebP, BMP), turned as
    their EXIF says. No colour profiles, SVG or AVIF.
  - LUT FX's library `.cube` now loads live through the same fetch.
  - A CLI test (`--assets`, `--png`) writes the library picture and a `data:` one back byte for
    byte and reports a missing asset. 4 sabotages on that path, all caught.
  - JPEG against Chrome isn't measured yet.
- Still 31 of 107 shipped flows: no shipped flow uses Image Loader with everything else native.

Gates: eslint, vue-tsc, the whole vitest suite recording (6136 passed), every replay exact, cargo
fmt, clippy (default, gpu, `hid` on latch-net and latch-cli, `camera` on both), the whole cargo
suite with gpu.

Next: midi-file-player and -recorder (pure once the bytes arrive, which `--assets` now gives),
then file-open and file-save (`--pick`, `--out`), then N6.

---

## 2026-12-16 (late night, cont.): Webcam Snapshot native; 255 nodes (branch `rust-rework`)

- **Webcam Snapshot** (`latch-gfx/src/webcam_snapshot.rs`): a camera of its own, and stills on
  a trigger's rising edges, at most one per 100 ms, held until the camera paints.
  - fakeCanvas now takes a camera's `<video>` in `drawImage` and logs it as its handle
    (`video#n`). Three net stories, 50 cases, 212 frames, all exact.
  - The TypeScript quirks kept as they are:
    - A refusal isn't asked again until the device or resolution changes, compared as
      `deviceId ?? ''`, so null, '' and undefined count as one.
    - An absent device (undefined) reopens the camera every frame, because the state's null is
      never `undefined`.
    - A resolution that names something on Object's prototype ('toString') asks for no size.
    - An edge while refused is held, and the still is taken once a camera opens.
  - 26 sabotages: 24 caught. The 2 survivors needed stories added; the 2 left are equivalent (a
    stream check that `initialized` already covers, a canvas freed at dispose that nothing
    records).
- **The 'default' bug, fixed:** fixed in the app (`initWebcamSnapshot` leaves 'default' out, as
  Webcam does), and the texture gets its node id.
- **Live:**
  - The renderer draws `video#n` from that camera's newest frame, the right way up. Test with 2
    sabotages, both caught.
  - The native camera refuses an exact device it doesn't have with OverconstrainedError, as
    Chrome does.
  - Checked with the real camera: a metronome at 60 BPM into Webcam Snapshot (480p, mirrored)
    captured on every beat at 640 × 480.
  - Mirroring was checked numerically, not by eye. The mirrored still correlates 0.93 with the
    plain one flipped and 0.45 unflipped. The PNGs were deleted.
  - Opening the camera stalled the first frame about 3.5 s this time; the loop then runs the
    missed frames.
- **Still 31 of 107 flows:** Webcam Snapshot completes no shipped flow. Every port that would
  complete one is a model, OpenCV, 3D or audio (RUST_REMAINING §1).
- **Texture to Data** (`latch-gfx/src/texture_to_data.rs`), on his "the pixels are the contract":
  the data category is all native (42 of 42).
  - `ImageData` reads nothing: the recordings tag a texture read back into a canvas (the
    overlays depend on that tag), so it is a handle naming its texture
    (`image-data-of#texture#<name>`), refused as Chrome refuses the arguments (a read too big).
  - `base64` and `blob` are `toDataURL('image/png')`, a new host call
    (`Gfx::canvas_data_url`). A recording names the read
    (`data:image/png;base64,canvas-read-<n>`), and a live renderer encodes the read's pixels.
    The encoder moved from latch-cli into `latch_canvas::png`, which `--png` uses too.
  - `toDataURL` of a canvas holding a texture reads it as the texture drawn over it
    (`drawImage(texture, 0, 0, w, h)`), logging every size set since the last read: the module
    shares one canvas.
  - **Caught on the way:** a first try read every texture-holding canvas through the reader. Text
    and Tracking Overlay take texture backgrounds through that tag (`putImageData`), and the app's
    try/catch hid the throw, so their recordings silently lost their backgrounds. Blob Track's
    replay caught it. The tag path is back, and a fake test pins both paths.
  - **App bug fixed:** a camera's texture holds its `<video>`, whose `width` is 0 (measured in
    Chrome). The node read a webcam at 512 × 512, squashing it; it now falls back to
    `videoWidth`, as Snapshot does. A story texture of kind `video` covers it.
  - Grid sequences can now name the grid's texture (`{ $texture: 'grid' }`). One shows that a
    capture which throws after sizing the canvas leaves those sizes for the next read: the app
    shares one canvas across the module.
  - Sabotages: 17 tried, 14 caught. The other 3 are equivalent: a camera texture's size natively
    is already its picture's; a node is rebuilt at Play; a texture's size is a whole number.
  - Chrome's camera permission for localhost:5181 had gone back to "ask", so the check measured
    a bare `<video>` instead. A permission bubble may have shown in Chrome; the tab was closed.
- **Texture Display: held back.** A native no-op replayed the null cases, but where its input is
  a texture the app's `_display` is a DOM canvas, which the recorder can't keep: 6 of 25 cases
  went unchecked, over the replay's cap. It stays an editor face until the recorder can name
  that canvas. 256 nodes native.

---

## 2026-12-16 (late night): the audit of ICU and webcam, and a live camera (branch `rust-rework`)

He allowed the camera prompt and asked for an audit first. An independent reviewer went through
e6f62341 (ICU) and 7cd96f8b (webcam, snapshot) in its own worktree, measuring every claim. What
it found, and what became of each:

1. **Array Sort, Unicode 17/18:** ICU4X's collation data is Unicode 18, Node's ICU 77 is 16; V8
   sorts characters new since then after Han by code point, ICU4X by script. Measured (two such
   characters in the corpus, counted as differences) and documented in `latch-intl`.
2. **Format Number, missing languages:** some 50 of V8's 240 languages (gsw, dz, agq, ...) have
   no data in ICU4X's compiled set and format with root's. Measured (gsw in the table),
   documented. Closing it needs data generated for every CLDR locale (icu4x-datagen).
3. **Aliases and `-u-` keywords:** uz-AF and pa-PK (Arabic script), ur-IN's digits, `nu-fullwide`,
   arabext's separators and `va-posix` aren't applied. Measured and documented, not fixed.
4. **Currency spacing:** ICU spaces a code from the number only next to a decimal digit (Nd);
   hanidec's digits are letters. **Fixed** (`icu_properties`' general category);
   `zh-u-nu-hanidec` must now match, and it does. The intl budget is 7017 with 1–3 added.
5. **Flow Store timing:** my "answers by the second frame" table (the previous entry) was a
   heuristic, and wrong: the recorder has no IndexedDB, so every Store read fails, at a frame
   set by when the read settles. **Replaced** (2a83f2f7): the recorder logs that frame
   (`storeSettled`) and the replay answers pending reads Failed from it. The reviewer also
   found `flowOfNode` kept the first flow's Pinia store for every later flow and answered
   nothing for 2–7 frames (a lazy import). **Fixed** in the recorder: each flow hands its own
   store over at once (`__setFlowsForTest`). show-guardian's Store now settles at frame 1.
   Still true: Store writes are on a real timer that doesn't fire while a flow records, so flow
   vectors don't test Store persistence (Store's own node vectors do).
6. **Fake canvas sizes:** happy-dom kept whatever it was given (-20, `true`, 2^31). The fake now
   sizes as a browser does (WebIDL unsigned long, then HTML's reflection) and logs the number,
   as the native side does. Tested in `fakeCanvas.test.ts`.
7. **Snapshot of something that isn't a texture:** checked in Chrome on the dev server (three
   r187): `renderToCanvas` with a number, a string, `true`, an array or a plain `{ image }` throws
   `Cannot read properties of undefined (reading 'elements')`. The fake held anything. Now the
   fake throws it and native Snapshot fails the same way; the recorded stories caught a native
   without it.
8. **Raster paths and the transform:** points took the scale at the fill, not as they went in.
   **Fixed** in `latch-canvas`: paths are kept on the pixels, calls under a factor of 0 are
   ignored (as Blink does), and a stroke is outlined in the space current at the stroke. No
   node hit it yet. Six sabotages, all caught (the arc's control points needed an area check).

Minor, left: a Webcam `device` given as an object compares by identity in the browser and
differs in the replay only; `MAX_READ` refuses a 5000 × 4000 read on purpose. Unproven: a
`videoWidth` that changes mid-stream, `play()` failing after `getUserMedia`, and the live
default locale coming from `LANG` (a Finder-launched app has none).

- **Live camera (ca7c9219):** `--features camera` on latch-net and latch-cli, macOS for now.
  - AVFoundation capture on a thread of its own; frames come as BGRA, cropped and scaled to the
    size asked for, as Chrome's crop-and-scale gives them. This FaceTime camera only gives
    1280 × 720, so a preset alone left it at 720p.
  - The newest frame is kept; `Net::frame` hands it to the renderer (`Gfx::camera_frame`), which
    uploads it once into the Webcam's texture, flipped as three uploads a video.
  - Access: authorized opens; not determined asks (macOS's prompt) and is refused until
    answered, and the node's 3 s back-off asks again. This Terminal already had access.
  - Checked live: webcam-kaleidoscope at 640 × 480 through `--png` (the picture right way up, in
    true colour, cropped not squashed) and `--window` (90 frames). The PNGs were deleted after
    (people in the room).
  - The renderer's side has a test (8 sabotages, all caught). The AVFoundation code is checked
    only live.
  - Opening waits for the first frame (about 1.4 s here), which holds up the frame loop.
- **Chrome check, done** (the app on `npx vite`, Snap and Print, once he'd allowed Chrome's
  bubble):
  - Webcam showed the camera, and Snapshot captured it on the trigger.
  - Stop stopped the track, and Play asked again at once (the back-off reset).
  - Chrome answered a 640 × 480 ask with exactly 640 × 480 from this 720p-only camera, the
    native camera's crop-and-scale. No console errors.
- **Found, app-side:** Webcam Snapshot asks for `deviceId: { exact: 'default' }` with its
  default Camera setting. Chrome refuses that for video (OverconstrainedError, measured), so the
  node never opens a camera unless one is picked. Webcam itself leaves `'default'` out. It's on
  `main` too.

---

## 2026-12-16 (night): ICU, webcam and snapshot; 254 nodes, 31 flows (branch `rust-rework`)

He said "make the right calls", so the calls are recorded in `plans/DECISIONS_2026-12-16.md`
("Calls made 2026-12-16 (night)"). In short:
- ICU4X: done.
- The asset contract proposal: accepted.
- PNG: compared as pixels.
- The browser-only list: accepted.
- Audio: on bellowsjs 1.0.0 and route B.
- No camera prompt.
- MSRV: 1.88.

- **ICU (e6f62341):** new crate `latch-intl` runs Format Number and Array Sort on ICU4X, the
  way V8 runs ECMA-402.
  - V8's locale list is in `native/defs/intl.json`, written by `nativeDefs.test.ts`.
  - `_semantics/intl.json` checks 38,852 cases. All must match except 13 locales whose CLDR
    data differs (within a budget).
  - Vector files now record the default locale (`Clock::locale`).
  - Completes github-stars.
- **Webcam and Snapshot:** completes show-guardian, webcam-kaleidoscope, blob-cam,
  thermal-photo-booth and thermal-snap-print.
  - The camera is scripted in the tests (`tests/helpers/fakeCamera.ts`):
    - a story says the camera's size or how asking for it fails;
    - each ask is logged (`camOpen`), each stopped track (`camClose`) and each frame's upload
      (`gfxVideo`);
    - a flow has a 640 × 480 camera.
  - Native side:
    - `Net::camera_open`/`camera_close` and `Gfx::video_texture`;
    - the shared camera, its 3 s back-off and its release are `latch-gfx`'s `Cameras`.
  - Snapshot draws the texture at its own size (`Op::DrawImageAt`) and mirrors with
    `Op::Scale`. The raster now takes a scale.
  - App changes, both small:
    - Webcam and Snapshot name their textures by node (`createTexture(src, nodeId)`);
    - the last Webcam to stop clears the retry back-off, so Play asks again at once.
  - Replays: webcam 94 frames exact, snapshot 271. All 6 webcam flows are exact.
  - The flow replay's host gained a Store table that answers by the second frame, as the
    recorder's IndexedDB does (show-guardian's Store).
  - Sabotage: 21 tried; 17 were caught as they stood.
    - One gap: Stop must clear the back-off. A story frame now covers it, and it's caught.
    - Three were redundant code, now removed: the back-off cleared on success, Snapshot's
      reset on dispose (the engine makes nodes anew at Stop), and a `?? false`.
    - Texture freeing on dispose isn't observable in the replay.
  - **No live camera:** no live host opens one, so native Webcam says "Webcam access denied".
    A real camera (nokhwa or AVFoundation) needs his OK for the macOS prompt.
  - webcam-snapshot waits: it draws a `<video>` into a canvas, and it completes no shipped flow.
- **Cruft:**
  - `native/mutants.out` was tracked by accident (from 8a30c07f); untracked and ignored
    (e3a314d0).
  - Removed: `dist/`, old scratchpads, and in the main checkout `dist`, `out`, `coverage` and
    `dist-electron`.
  - `cargo clean` after each commit.
- **CI flake:** Native Replay failed once on live_dmx's "Stop sends a blackout last" (a Linux
  pty hangup). It passes locally. I tried keeping the pty open, but that broke the serial lock
  on macOS, so it's reverted. If it recurs, it needs a Linux-side fix.
- **Next, greedy:** every port left is a model (N7), OpenCV, 3D (decision 3) or audio (N6). Each
  of mediapipe-face/-pose/-hand, YOLO, live2d, cv-optical-flow, cv-background-subtraction and
  text-generation completes one flow. synth with audio-output completes 3 and
  bellows-instrument 5. Audio is accepted (route B), so N6 is the next big step.

---

## 2026-12-16 (close of day): where the rust rework stands (branch `rust-rework`, 98e02528)

- **Done:** 250 of 408 nodes native; 25 of 107 shipped flows run fully native. All of logic,
  math, string, code, subflows, messaging, conduyt, projection and timing are native. Devices
  run live on real hardware: MIDI, serial, DMX, BLE, gamepads and now Stream Decks
  (`--features hid`). Windows, PNGs, Canvas 2D text and shaders are native on wgpu.
- **Left: 158 nodes, 82 flows.**
  - audio: 52 nodes (N6), with equalizer and the record nodes.
  - 3D: 33 nodes (decision 3).
  - AI models: 24 nodes (N7).
  - characters, OpenCV, ffmpeg, emulation: 26 nodes.
  - files, camera and the rest: about 23 nodes (data 3, connectivity 4, inputs 6, visual 6,
    outputs 3, debug 1).
  - Some will never be native and are proposed browser-only (`BROWSER_ONLY_2026-12-16.md`).
- **What "done" means:** every node native or marked browser-only, every flow native or split,
  and N8 (RUST_REMAINING §2).
- **Every remaining port waits on a call of his:** `plans/DECISIONS_2026-12-16.md`, in order:
  1. audio: 34 flows on audio-output alone;
  2. the 3D route;
  3. the asset contract, with PNG bytes and the camera (webcam blocks 29 flows).
  Then ICU, N7, encoders, OpenCV, the browser-only list and audio-code.
- **Checks only he can do:** hardware (BLE devices, gamepads, Open DMX, a Stream Deck, a Pi).
- **Open with him:**
  - The webhid blue-drop bug: report it upstream? Look at `main`?
  - Offer (don't open) the `main` PRs for Graph's Points clamp and a5a84021's
    `isRenderTargetTexture` fix.
  - PRs #34, #35 and #36 are his to merge or close.

---

## 2026-12-16 (late evening): live Stream Decks over USB (branch `rust-rework`)

- **State:** the Stream Deck runs on real decks natively: `latch run <flow> --stream-deck
  <serial|model|any>` in a `latch` built with `--features hid`. Counts unchanged (250 of 408
  nodes, 25 of 107 flows). DECISIONS row 10 is struck: it needed no call (the protocol is MIT,
  like LATCH), only his deck to check.
- **The protocol** (`latch-net/src/stream_deck/`, no feature): the part of
  @elgato-stream-deck/core 7.9.0 the app uses, ported with its MIT notice. `models.rs` has every
  USB model by product id (not the Galleon K100 or the Network Dock, which `requestStreamDecks`
  can't reach either). `Driver` gives the reports for `fillKeyColor`, `fillPanelBuffer` and
  `clearPanel`, in the library's order (keys, then encoder lights, then the touch strip). It
  reads key reports into presses. It writes nothing itself, and a host gives the JPEG encoder.
  `pad_feature` and `feature_lengths` do the webhid wrapper's padding, with the length read from
  the device's report descriptor.
- **Checked:** `tests/unit/vectors/adapters.test.ts` opens every product id through webhid's
  real `openDevice` on a fake WebHID device (`FakeHid`). The JPEG stand-in is the size, then the
  pixels. The run is recorded into `_adapters/stream-deck.json`: each packet's length, first
  bytes and FNV-1a hash, the errors, and the presses. `replay_stream_deck` (latch-nodes
  `tests/adapters.rs`) matches all 19 models and 11,992 packets exactly.
  - 28 sabotages: 23 caught at first. Then 2 more were caught with unit tests: an exactly full
    last packet, and a NaN colour.
  - 1 was dead code (Studio's grid offset), now removed. 2 are equivalent: a black strip looks
    the same flipped, and the Neo's light-only keys take the colour path either way.
- **Found, in the app's library:** webhid 7.9.0 (still the latest) pads a feature report with a
  copy that stops a byte short. A key colour `[3,6,key,r,g,b]` therefore reaches a deck whose
  descriptor makes the report longer as `[3,6,key,r,g,0]`, without its blue. That is likely
  every gen2 deck, though unconfirmed without one. The native padding keeps the blue, and the
  replay checks that only that byte differs. **His:** whether to report it upstream, and whether
  to look at Stream Deck colours on `main`. Nothing was filed.
- **The live host** (`latch-net/src/live_hid.rs`, feature `hid`):
  - Crates: hidapi 2.6 with `macos-shared-device`, so a deck isn't locked against other apps.
    jpeg-encoder 0.6 at Chrome's quality (0.9); 0.7 needs Rust 1.87, past the workspace's MSRV.
    A `hid` build that is handed out owes the IJG notice in its docs (jpeg-encoder's DCT comes
    from libjpeg).
  - Each deck gets a thread, behind a small `Port` trait. The thread makes its calls in order,
    reads keys between them and files each call's end. It is tested with a fake device: order,
    padding, presses, unplugging and close.
  - The chooser opens the deck that `--stream-deck` names. `Net::deck_chosen_up_front` makes a
    deckless node choose without a click: at its first frame, then every 3 s while none is
    found (DMX's `--serial` pattern). This is unit-tested on the node.
  - Not checked: real hardware. Also the IOKit, hidraw and Windows details: report ids on reads,
    feature reports shorter than the descriptor, and whether a second open of the same deck works.
- **CI:** the protocol and its replay run in CI. The `hid` feature doesn't (on Linux it needs
  libudev, like `ble` and `gamepad`). This is in the CI follow-up of DECISIONS/RUST_REMAINING.
- **Next:** his calls in `plans/DECISIONS_2026-12-16.md`; the hardware check for a deck is in its
  "Checks" list.

---

## 2026-12-16 (evening): Stream Deck native on host deck calls (branch `rust-rework`)

- **State:** 250 of 408 nodes; flows still 25 of 107 (no shipped flow uses a Stream Deck). This
  was the last of BROWSER_ONLY §4 row J and the last port needing no call of his.
- **New host calls** (`latch-core/src/net.rs`, a "Stream Decks" section): `hid_supported`,
  `deck_request` (the chooser) → `DeckInfo { handle, model, buttons, panel }`, `deck_list` /
  `deck_listed`, `deck_events` → `DeckEvent { Down, Up, Error }`, `deck_fill_key`,
  `deck_fill_panel`, `deck_clear`, `deck_close`, each answered later through `deck_done`, and
  `deck_wait` for an action that awaits. Also `local_get` / `local_set` (localStorage: the owner
  entry). The defaults are a page without WebHID, so a live host has no decks yet.
- **Where a node is kept:** `Ctx::place()` (`placeOfNode`: its flow and its id there, a
  subflow's node shared by its instances) replaces `in_flow`; `flow_of_node()` reads it. A new
  shared hook, `Shared::gc_places(alive)` (`resourceAlive`), runs after `gc` when an edit
  removes ids, asking `Store::holds(flow, node)`. The replay calls it at Stop with "the story's
  flow holds the node", as testNode's GC reads the flows store.
- **The port** (`latch-gfx/src/stream_deck.rs`):
  - `DeckTable` is the module's state as shared state behind an `Arc<Mutex>`, which the node
    holds too, for its dispose. Dispose only records the node's place: Stop blanks those decks
    (`dispose_all`); an edit that removed the node closes its deck without blanking it, as the
    app's `peekDeck` finds nothing once the node is out of its flow.
  - The service's promise chains are `Step`s carried on as each call ends, in the order the
    calls were made: a colour round a key at a time, a panel send, a reopen's listing, then its
    blank or its closes. A chain touches the deck it started on, by serial, so a deck chosen in
    its place isn't changed.
  - `to_colors` moved to `latch-core::colors` (CONDUYT re-exports it). `probe::Probe` is shared
    within the crate; the pass shader is in `native/defs/node-shaders.json` as `stream-deck`.
- **Recording:** `tests/helpers/fakeStreamDeck.ts` scripts the library (mocked in both vector
  runners): `deckPlug`, `deckAllow`, `deckPick`, `deckFail`, `deckKey`, `deckError`, `local`.
  A call settles at the fake's next apply, so a chain goes a step a frame, and an action's calls
  settle at once (`acting`). How each waiting call ended is logged before the frame
  (`deckSettled`), so the replay takes outcomes from the recording rather than recomputing the
  fake's failure rules, whose timing it can't see. `prepare` now runs per story after the
  resets (it preloads the library).
- **Checks:** 8 stories, 321 frames exact (grid included). 46 sabotages: 43 caught, 2 more
  after adding frames for them (a picture while colours are being sent; a 0.07 s panel gap), 1
  equivalent (null colours: the page sends null through `toColors` to nothing, as undefined).
  Three are caught only by unit tests: a reopen for a node an edit removed, an edit's blank of a
  node still in its flow, and the round's end on a deck with no keys. One story per node can't
  show those, nor another node's deck blocking a reopen.
- **His:** a live HID adapter. Either the `elgato-streamdeck` crate (0.14, hidapi, MPL-2.0: a
  licence call) or a port of the MIT `@elgato-stream-deck/core` protocol onto `hidapi`. Either
  needs his deck to check (RUST_REMAINING §4 item 7).
- **Next:** every port left waits on a call of his. They are gathered, ordered by what each
  unblocks, in `plans/DECISIONS_2026-12-16.md`: audio (34 flows on audio-output alone), the 3D
  route, and the asset contract with the camera come first.

---

## 2026-12-16 (afternoon): Store native, its table a host call (branch `rust-rework`)

- **State:** 249 of 408 nodes; flows still 25 of 107 (the one flow Store helps also waits on a
  port earlier in the greedy order). Graph (99b4536c) and Store are pushed together.
- **CI on 18641599 (LUT FX):** red only because GitHub never gave the mac-arm64 Electron build a
  runner. Every real job passed, both native replays included.
- **Why Store:** it was the last data node needing no call of his (BROWSER_ONLY §4, row J). It
  waited on how a native host keeps values: that turned out to be the same shape as the asset
  library, a host call answered after the frame.
- **New host calls** (`latch-core/src/net.rs`): `Net::store_get(id)` / `store_got(ticket)` →
  `StoreRead { Row(value), Missing, Failed }`, `store_put(id, value)`, `store_delete(id)`. The
  default answers `Failed`, as a browser without IndexedDB (private mode): values then last in
  the nodes' cache for the run.
  - Recorded as calls `storeGet`, `storePut`, `storeDelete`. The fake (`fakeNet.storeTable`,
    mocked in as `db.store`) takes the row as it stands when asked and answers at its next apply,
    recorded as the before-event `{ storeGot: [id, value] | [id], failed? }`. A story scripts the
    table with `{ storeRow: [id, value] | [id] }` and `{ storeOff: true }`.
  - LiveNet keeps an in-memory table for the run, so a value outlives Stop and the 500-name
    cache. Where it lives on disk is his call, the same one as where files live
    (ASSETS_2026-12-16.md); not built.
- **The node's flow:** `Ctx::flow_of_node()` (`flowOfNode`), set by the engine from the node's
  expansion origin (its subflow, which the app's flows store holds too) or the running flow.
  Stories set it with `{ flow: 'F' }` in their first step, which net.test.ts turns into the flows
  store; the replay reads it from there.
- **The port** (`latch-nodes-pure/src/data/store.rs`, `store_values.rs`):
  - `StoreValues` is the module's cache as shared state: least-recently-used past 500 names, a
    waiting write never dropped. Each entry has a serial, so a read begun for an entry dropped
    since lands on nothing, as it lands on an orphaned object in the page.
  - The 200 ms write timer runs on the timer clock, checked as a Store runs and between frames,
    due-ness rounded to the nanosecond as DMX's is. Stop writes what's waiting.
  - `Seen::arrive` is `itemArrived`'s rule with Add unwired, now shared with Split, Join and
    Batch.
  - Not ported: `forgetFlowValues`, an editor action (a flow deleted).
- **Grid:** Store is in `NO_GRID`. Its write timer is the page's in the grid, which never fires
  within a case while the grid's frame times jump seconds, so the two sides would disagree about
  writes for reasons that aren't Store's.
- **Checks:** 8 stories, 589 frames exact. 42 sabotages:
  - 37 caught at first. 3 more after adding stories for them: `'ALL'` on a name holding
    different values in each scope, and a name changed while Value changes during the read.
  - 3 of the 40 are caught only by `store_values.rs`'s unit tests: the depth limit (the vector
    encoder refuses a value deeper than can be kept), a read landing on a dropped entry (needs
    501 names in one frame), and the timer firing between frames (the replay runs Stop's flush
    right after).
  - 2 equivalent: whether answers land before or after the flush, and the page's
    `!pending.has(id)` check. Every write marks its entry loaded and Read Again refuses while a
    write waits, so neither can show.
- **Open:** stream-deck is the last of row J (needs his deck). The rest waits on his §4 calls.

---

## 2026-12-16 (small hours): LUT FX and Graph native, and the asset library as a host call (branch `rust-rework`)

- **State:** 248 of 408 nodes; flows still 25 of 107 (no shipped flow uses LUT FX). LUT FX is
  18641599 (pushed).
- **Why this one:** he asked for the native route wherever it's bounded ("shouldn't have to be
  browser only"). LUT FX was the one node in the asset-contract group that needed no contract to
  start, and building it settled how a library lookup is recorded (ASSETS_2026-12-16.md, "How
  it's recorded", now describes what was built).
- **New host calls:**
  - `Gfx::data_texture(owner, w, h, rgba)` / `data_texture_free`: a texture of CPU pixels
    (three's `DataTexture`, first row at the bottom, linear, no mipmaps). Bookkept by
    `Targets::data` / `data_freed` as `<owner>/data<n>`. The wgpu renderer has it. A GPU test
    (`a_lut_table_is_read_the_right_way_round`) runs identity and mono tables through the `lut`
    preset; a flipped table fails it. The preset itself was already in the Chrome pixel check.
  - `Net::asset_ask(id)` / `asset_answer(ticket)`: `assetStorageManager.getAssetUrl`. The
    recorders log `['assetUrl', id]` and answer when the fake next applies a frame (as IndexedDB
    answers after the frame), recorded as the before-event `{ assetUrl: [id, url | null] }`. A
    story scripts the library with `{ asset: [id, url] }`. A live host answers null until the
    contract, as a browser without the file does.
  - The app gained `ThreeShaderRenderer.createDataTexture` (LUT FX used `new THREE.DataTexture`
    itself), so the fake can log the upload. Same texture, same settings.
- **The node** (`latch-gfx/src/lut.rs`, the `.cube` parser, looks and pixel layout;
  `image_fx_lut.rs`):
  - The table is held as f32, as the app's `Float32Array` (a story level rounds a byte apart
    otherwise).
  - A look named like an Object key (`toString`, `__proto__`) throws V8's message.
  - Loads are promise chains that outlive the node state that began them: after Stop or a new
    file they still fetch once the library answers, and only their result is dropped. So they
    live in a shared `Luts`, moved on at each LUT FX run and between frames, and let go of on
    Stop or delete once they settle. Unit tests cover what the recordings can't see (a dropped
    load still fetching, then going).
- **Replay fix:** testNode's `stopNodes` runs every GC with no node left after disposing; the
  engine's Stop doesn't, and neither did the replay. The first story to render before a Stop
  showed it (`gfxFree`). The replay now runs it too. RecordedNet also names an unmade fetch when a
  recording ends one (it was an index panic).
- **Checks:** 973 frames exact (5 stories with the grid's). 43 sabotages:
  - 35 caught by the replay, 4 of them after adding cases for them (a `data:` URL, a 300, size 65,
    lines of four numbers). The f32 one was a weak stand-in, so it was rewritten as the real
    mistake: the table kept as f64.
  - 3 only change what's kept: a dropped load kept, Stop not letting go, no pump between frames.
    The `Luts` unit tests catch them.
  - 5 equivalent: the CR the trim already takes, a `#` line's key matching nothing, a NaN clamp
    NaN can't reach, an error already empty, and a "choose" message only a renderer without
    data textures could show.
- **Graph** (`latch-nodes-pure/src/debug`): its `_point<i>_x/_y` outputs, which only its view
  reads, ported exactly as Monitor's are (BROWSER_ONLY §2 had proposed a no-op). Its loop runs to
  Points by JavaScript's `<`, and the grid gives Points `1e21`, so it's in `NO_GRID`. `NO_GRID` now
  skips only the generated cases, as its comment always said, so Graph's own stories still run
  there. 22 cases exact, 5 sabotages caught. Like the app, it doesn't bound Points (the editor keeps
  it to 1–8): a flow file with a huge count hangs the app's tab and the native run alike. A one-line
  clamp on `main` would be the fix, then native follows: his call, not done.
- **Open:** the flows recorder has no library fake (no shipped flow needs it yet). A live host's
  library waits on his contract call (ASSETS §"His calls").

---

## 2026-12-16 (late night, later): Blob Track native, and CI red on Console (branch `rust-rework`)

- **State:** 246 of 408 nodes; flows still 25 of 107. DMX Out pushed (33282e50).
- **CI was red on 6e881517 (Console), my miss.** The registry check refuses a node with no
  outputs unless its entry says where its values go, and Console's entry didn't. I had replayed
  the vectors but not run the whole Rust suite before pushing. 2f654f05 marks it
  (`no_outputs("it prints through the host")`). The printer push's red was only a cancelled
  mac-arm64 Electron build, superseded by the next push.
- **Blob Track** (`latch-gfx/src/blob_track.rs`, with the other overlays):
  - Its 80-wide analysis grid is a second `Canvas2d`, drawn and read back with `get_image_data`
    as the Thermal Printer's picture is. The recorders answer the read with noise named by its
    number, so the grid, the blobs, their ids and the drawing over them all replay exactly.
  - The running background is a `Vec<f32>`, as the app's `Float32Array` (each luma rounded as
    stored); distances are V8's `Math.hypot` (`js_hypot`); labels go through `tech_label`.
  - Stories (`node.vectors.ts`): motion at three sensitivities, bright and dark, every box
    style, line kind and label; few large blobs and the 64 cap; tall and wide sources (the grid's
    rows, its 8-row floor, the background starting again); no source after a publish; ids carried
    to the nearest blob within reach; Changed quiet while one blob is kept; motion starting over
    after a dark frame. 856 frames exact (329 cases with the grid's).
  - 30 sabotages, 29 caught. The miss is the luma compared unrounded: f32 and f64 differ by under
    1e-5 against thresholds of 8 to 60, which noise frames can't show. It stays f32, as the source.
  - Its `node.test.ts` mocks the overlay module, so it skips recording.
- **Docs:** BROWSER_ONLY §4 had gone stale (26 of its planned nodes are native since it was
  written): struck through, and §5 notes its flow counts are from then.

---

## 2026-12-16 (late night): Console and DMX Out native (branch `rust-rework`)

- **State:** 245 of 408 nodes; 25 of 107 shipped flows run natively (dmx-breathing-light is new,
  its last node DMX Out). Console (6e881517, pushed) prints through `Net::console_log`, recorded
  as `consoleLog` calls through a one-line `services/debugPrint.ts` (59 cases exact, 5 sabotages).
- **DMX Out** (`latch-nodes-pure/src/outputs/dmx_out.rs`, beside its frame helpers and DMX
  Fixture; the pure crate already holds nodes that use the host, as Console and Pointer do):
  - `Net` grew Web Serial's port objects: `serial_ports` (`getPorts`), `serial_port_usb`,
    `serial_port_open` with options, `serial_port_break`, writes and flushes that may stay
    pending (`SerialIo`), abort, close, `kiosk`, and `serial_chosen_up_front`.
  - The node's promises are jobs on each port's queue (`onPort`), run after the executor's
    outputs, the ports taking turns a step at a time as the microtask queue interleaves them.
    The recordings pin the order: a port let go of flushes, the new one opens (and, if that
    fails, looks for the replugged interface), then the old one closes. Timeouts are on the timer
    clock (total time); a reading the browser takes between frames is the page's clock, kept as
    an offset.
  - State lives in a shared `Dmx` (chosen ports kept across Stop, as the app's module map;
    Stop's blackout and close outlive the node; a deleted node's port stays taken until any
    choose, as `resourceAlive` is only asked then).
- **Recording:** the scripted serial (`fakeSerial.ts`) has numbered ports the page may use (USB
  ids, `setSignals` or not, held open elsewhere), hanging writes, per-port open failures and kiosk
  mode. A step can `stop` (Stop and Play, once its time's timers have fired: the native replay
  calls `between_frames` then `dispose_all`), and a node's action is recorded as the frame's
  `actions`, replayed as a press. Port stories run in a flow, with the flow's session token drawn
  before any frame. DMX Out's own `node.test.ts` mocks its ports, so it skips recording.
  Eight stories, 589 frames exact (208 cases with the grid's), plus a delete test in
  `net_stop.rs`. 14 sabotages of the node, all caught (Open DMX's 30-a-second cap only once a
  story had a frame between the two intervals), 3 of the delete path and 2 of the live one. The
  saved `usb` is data the node reads without a control, listed with EEG Classify's `model` in
  the grid's table check.
- **Decided, against the plan's proposal (B.2):** a native run is not a kiosk. `latch run
  --serial <path>` stands for the click, as it does for Serial Port and CONDUYT Board, so a flow
  chosen on another machine (or never) drives the interface the operator named. Kiosk adoption is
  ported and replayed, and a live host answers no. Say if you want it the other way (a native run
  adopting only the saved `usb`).
- **Live:** 8N2 at 250,000 baud on the `--serial` port, Open DMX's break by `set_break`, flushes
  (`tcdrain`) bounded at a second, writes at 100 ms; `latch run` sends Stop's blackout as it ends.
  `live_dmx.rs` drives a pseudo-terminal and reads the frames and the blackout. **Needs your DMX
  interface:** the break above all (a pseudo-terminal has none), and whether your ENTTEC's driver
  takes 250,000 baud.
- **Next:** blob-track on canvas read-back; stash coverage; then everything left waits on your §4
  calls (ICU, Store, N6 audio, N7 models, cameras).

---

## 2026-12-16 (night): the Thermal Printer native, on canvas read-back (branch `rust-rework`)

- **State:** 243 of 408 nodes (the Thermal Printer). His call on §4.11: "do the thing that makes
  this possible to do, shouldn't have to be browser only", so the printer composes its picture
  natively on `latch-canvas`.
- **Reading a drawn canvas back** (the printer's `getImageData`; no node needed it before):
  - fakeCanvas takes a reader from the recorders. Each read logs the canvas's calls since its last
    read as `['gfxCanvasRead', n, ops, rect]` and holds xorshift noise seeded `canvas#n`; the
    `ImageData` travels as `image-data#n`. The replay host makes the same noise, so everything the
    node does with the pixels (dither, bytes, chunks) replays exactly.
  - Arguments are taken as Chrome 150 takes them, measured there: `[EnforceRange] long` with its
    three messages (not a long, infinite, out of range), a zero side an `IndexSizeError`, a
    negative side reading the other way, a huge read the `RangeError` (past 64 MB on both
    sides). A refused read is logged with its message and takes the pending calls all the same,
    since the app's canvas is shared by every printer.
  - Natively `Canvas2d::get_image_data`, `Gfx::canvas_read` (the renderer crops `latch-canvas`'s
    picture), and `Gfx::texture_version` / `is_render_target`, which the printer compares. The
    fake's textures now carry three's `version` (bumped at each canvas upload) and
    `isRenderTargetTexture`.
- **Image smoothing in `latch-canvas`**, measured on 11 new Chrome pictures (`printer-*`: a test
  card shrunk and grown at each quality). Chrome draws a canvas grown at 'high' with Skia's
  bicubic and everything else bilinear, with no mipmaps even shrunk 3.3×. Every one lands within
  1 of Chrome's. The printer's text is 13–15% lighter natively, as all glyph edges are (Core
  Text's smoothing); growing the outlines evenly doesn't close it, so it's bounded like the other
  text pictures.
- **The node** (`latch_net::ble::printer::node`): compose (shared canvas, as the app's module
  has), the adapter (transport resolution with name and protocol preferences, the last resort),
  paced 100-byte chunks with cat-printer pauses, presses that wait, feeds, reconnects. Six net
  stories on fake printers of every language: a slow link, a drop mid-print, refused writes, a
  refused read, unbinding, a still picture and a size-less one. 843 cases, 1823 frames, all exact;
  12 sabotages, all caught (one only after the fix below). Its `node.test.ts` mocks the adapter
  and canvas, so it skips recording as Buzz's does. A node's stories now get 30 s: the printer's
  274 frames take about 4 s alone and passed the 5 s default under a loaded whole-suite run.
- **Found on the way:**
  - `strict_eq` compared two handles (`Value::Opaque`) as different objects, so a texture never
    matched itself natively, where the app sees the same texture object. The printer would have
    re-read a still picture ten times a second. A handle now names one object. The live-source
    sabotage went uncaught until then, and no story had a still texture: stories can now script
    one (`{ texture: [name, w, h, 'image'] }`, `{ textureUpload: name }`).
  - Stop now lets the app's two printer canvases go (a lifecycle in `node.ts`), so each recording
    starts on a fresh one, as native does. It also frees them at Stop.
  - a5a84021 (app): the preview froze on a shader's picture, because three r184 gave render
    targets a sized `image`; `isLiveSource` now asks `isRenderTargetTexture`. This bug is on `main`
    too, and is worth a small PR there (not opened).
  - 99dc049f: new subflow ports at heights 0 and -0 kept the file's order in the app (V8's sort);
    native put -0 first.
- **Audit of the load sync** (an independent read):
  - The signature hashes id, name, type and nodeId, where the app stringifies the whole records.
    Both move together: nothing writes a subflow's port records while it runs, so extra keys or
    their order in a file never change mid-run. Left as is.
  - `update_graph` always syncs (latent).
  - A flow saved without an id gets a nanoid in the app (`flowDoc.ts`, `doc.flow.id || nanoid()`)
    but kept `""` natively, so an unconfigured Subflow (`subflowId` '') would have run it. Fixed:
    natively it's `(no id) #<position in the file>`, which nothing a file names finds and a file
    read again keeps. No recorded or shipped flow lacks an id (scanned); a unit test, sabotaged.
  - `fresh_id` collisions are documented.
  - `subflow-sync.json` only checks a load with an empty stash; the stash, the wire restore and
    takes-many aren't checked against app data yet.
- **Next:** the remaining §4 items are his. What's mine and left: stash coverage in
  `subflow-sync.json`; Blob Tracker after the camera (F).

---

## 2026-12-16 (afternoon, later): the load sync, and the thermal printer's bytes (branch `rust-rework`)

- **State:** 242 of 408 nodes, 24 of 107 shipped flows, all 44 recorded flows exact. No new node:
  the sync changes what files out of step with their subflows run, and the printer's half is
  library code its node will use.
- **The load sync:** the app runs `syncSubflowPorts` and
  `syncSubflowInstances` on every load and after an edit that changes a node's choice of subflow
  (`App.vue`'s watcher on `subflowPortsSignature`). The flow recorder and native didn't, so a file
  out of step with its subflows ran differently from the app. Measured: `subflow-budget.latch`'s
  Replicator had saved `_dynamicOutputs` of `sum` alone, so its `frac` output was missing from the
  recording. Now:
  - The recorder installs the same watcher, and lets an edit settle before the next frame, as an
    edit in the editor settles before the next animation frame. It also forgets removed wires
    between recorded flows (`forgetAllPrunedWires`, a new export: 13 recorded flows share the id
    `main`).
  - `latch_core::subflow_sync` ports both syncs, including the stash that brings a removed wire
    back with its port. The store syncs on load and on `update_graph`; on `update_flow` it syncs
    only when the signature changes; it does not sync on a rebuild after a write. `subflowDefault`
    moved to `latch_core::subflow_default`, since the Subflow Input node, the expansion and the
    sync all read it. `FlowNode.y` and `Port.name` are new, because the sync orders new ports by
    height and labels them.
  - `native/defs/subflow-sync.json`: the app writes what its load leaves of every flow file with
    subflows, and Rust checks against it. A port id the app has to make is random (`nanoid()`), so
    both sides write it as `(new)`. Only an input port gets one in the recorded flows, so no
    recorded output is keyed by a random id.
  - `subflow-sync.latch`: a file out of step with its subflows, then edited. Among the edits, a
    node switched to another subflow and back; a single input wired anew, which keeps its wire
    out; an input that takes many; a missing subflow; and an edit that doesn't sync. All 44 flows
    replay exactly.
  - 18 sabotages; 15 caught on the first run. Two of the misses had no case, and the flow has one
    for each now: `inst2`, a node out of step in its inputs alone; and `e14`, a wire that comes
    back though its single input is wired again, because the other wire (`e13`) was there when it
    went. The store's unit test checks the second as well. The third miss, syncing on the rebuild
    after a write, changes nothing, because no write while running moves the signature. A scene
    leaves out `subflowId` (presets.ts: "no preset or scene holds it"), a recall writes only the
    running flow's nodes, and port nodes never write their own data. `rebuild_from_store` says so.
- **Thermal Printer's bytes:** `latch_net::ble::printer` ports `escpos.ts` (`monochrome`: four
  dithers on grey levels kept as a `Float32Array` keeps them) and `printerProtocols.ts` (`buildJob`
  and `feedJob` for ESC/POS, Phomemo, cat, MXW01, YHK and LuckPrinter, the CRC, `catFlowControl`
  and `protocolFromName`). Numbers become bytes as a typed array takes them. Where the app would
  run out of memory, native stops early: an endless MXW01 feed stops at the 65535 rows its request
  can count.
  - `native/defs/printer-jobs.json` (the app writes it) holds 1,000+ cases: seeded pictures, a
    ramp of every grey and two flat greys (where single precision decides a dot), a 300-row
    column, every protocol over Darkness and Feed's edges (`NaN`, out of range, halves), Flip and
    density, feeds, pause notifications, and names. All exact.
  - 24 sabotages: 20 caught at first. Three needed cases, which the table has now: the grey
    pictures, and the column for Phomemo's 255-row blocks. The fourth, the cat energy's floor of
    256, can't be reached: Darkness is at least 1%, so the energy is at least 655.
  - The node isn't native. Every print starts from pixels Chrome's canvas composes, which the
    recorder can't make, so it's his call (`RUST_REMAINING` §4, 11). If native composes on
    `latch-canvas`, the node's own logic ports on the existing BLE layer: transport choice, a
    press waiting while it connects or prints, 100-byte paced chunks, waiting while a cat printer
    pauses, and the MXW01's data characteristic.
- **Next:** with Scene Morph, the sync and the printer's bytes done, every item left in
  `RUST_REMAINING_2026-12-15.md` waits on one of his calls (§4).

## 2026-12-16 (afternoon): Scene Morph, and the engine keeps the store's flow (branch `rust-rework`)

- **State:** Scene Morph is native: 242 of 408 nodes. Still 24 of 107 shipped flows (no shipped
  flow uses Scene Morph). Its two hand-written flows replay exactly in the app's recording, as do
  all the others.
- **Commits** (not pushed when written): cd3c9b7a (the trust rules), cdd9fbe3 (Scene Morph and
  the engine), and the docs and sabotage follow-up after it.
- **Why the engine changed:** Scene Morph moves controls on *other* nodes and Recall A writes
  into the flow, so the engine needed the flow as the editor's store holds it. The pieces, each in
  its own module:
  - `latch_core::trust`: what a scene, preset or control write may set (`isPresettable`,
    `safeDynamicControls`, the secret-id pattern), and the code-key rules the engine already had.
    The app writes its answers into `native/defs/scene-trust.json` (every definition's controls,
    plus crafted ids that cross each rule); the Rust is checked against all 5,000+ of them.
    Definitions now carry `password` for a password field.
  - `latch_core::scenes`: the flow's scenes as a load keeps them, `findScene`, `interpolate`,
    `morphScenes`, and the presets store's filters, through a `SceneView` the engine gives each
    node (`ctx.scenes()`).
  - `latch_core::store` (private): the running flow and its subflows, migrated as a load leaves
    them (migration moved out of `Graph::build`), every write to node data in them by
    `applyNodeData`'s rules. The graph is built from it.
  - `Request` replaces `OwnRequest`: overrides on any node, a commit, a data write. A node's
    dispose can hand back overrides it set (`Node::release_overrides`); Stop and removal clear
    them.
- **What the app does, measured from its recording (not assumed):**
  - A write to a node of the flow is seen at once, even later in the same frame: the browser runs
    the store's own node objects. A copy inside a subflow sees it when the frame ends.
  - A write to a Subflow or Replicator node rebuilds the graph *as soon as the writing node
    returns*: Vue's watcher runs in the microtask before the frame loop's next `await`. The rest
    of the frame runs the old snapshot of nodes, skipping removed ones, with their frame-start
    data but read through the *new* wires. A Replicator shrunk mid-frame lists its removed copies
    as `undefined` for that frame. Native does exactly this now (`Engine::run_all`).
  - A removed node shows its last outputs until Stop (`getNodeOutputs`); `Engine::outputs` now
    does too.
- **Harness:**
  - The flow recorder connects the presets store, as `App.vue` does.
  - `Ported::by_flows` marks a node whose recorded cases can't replay alone (Scene Morph's TS
    test fakes the store). The flow replay asserts a recorded flow runs each such node.
  - `Engine::update_flow` is a graph edit that keeps the engine's subflows (with their writes),
    as the editor's store keeps them; the flow replay uses it.
- **Checked:**
  - `scenes.latch`: 120 frames, two morphs over each other's targets, every lookup form, a held
    Recall firing once its scene exists, Stop, deletion, a target deleted and restored.
    `scenes-subflows.latch`: Recall writing a Subflow node's parameter and a Replicator's count
    (mid-frame shrink included). Both exact.
  - 15 sabotages, one at a time, across the trust rules, scenes, the store's write rules, the
    engine's write timing and Scene Morph (trig read while a scene is missing, overrides kept on
    Stop or removal, a mid-frame rebuild moved to the frame's end, copies running new data, a
    write changing a node's type or enabling code, among others): all 15 caught.
  - Whole native workspace tests, clippy, fmt, vue-tsc and the whole-repo eslint: clean.
- **CI was red on the LLM push (93474993), now fixed:** `llm-json/node.test.ts` runs WebLLM over
  a scripted GPU engine. CI records vectors from the whole unit suite (`npm run test:unit`), so it
  recorded those runs, and native, which has no WebGPU, can't replay them. My local recordings
  only ran the vector suites, which is why this didn't show here. The file now opts out of
  recording (`skipFile`), as the other files that mock what an executor calls do. Before a push,
  record and replay with the whole unit suite (`LATCH_VECTORS=… npx vitest run`), as CI does.
- **The load sync:** done after Scene Morph; see the next entry up.

## 2026-12-16 (midday): I.1, the LLM nodes and a live AI Endpoint (branch `rust-rework`)

- **State:** LLM and LLM → JSON are native: 241 of 408 nodes. They replay exactly (915 and 942
  cases). `latch run --connections` now runs AI Endpoint connections with the app's own chat code.
  Still 24 of 107 shipped flows: no shipped flow is LLM-on-an-endpoint alone (llm-poem uses
  text-generation).
- **Commits** (not pushed when written): b3e992a2 and a5ce71eb (LLM), 4971ed1a (LLM → JSON),
  214656a4 (the app's side), 08a4b90d (the live AI Endpoint), b4974245 (harness), 678d0737 (docs).
- **The pieces:**
  - `latch_net::chat` has one file per TypeScript file:
    - `engines` is `chatEngines.ts`;
    - `runs` is `chatRuns.ts`, kept through Stop and dropped on delete, as in the app;
    - `webllm` is the WebLLM service in a browser without WebGPU;
    - `llm` is the LLM node.
  - LLM → JSON is `latch_code::llm_json`. Its shape checks and loose JSON reading are the app's own
    (`shape.ts`, `@hackbuild/structured`), bundled as `structured.js`.
  - The app side: an AI Endpoint's chat moved out of `AiEndpointAdapter` into
    `aiEndpointChat.ts`, which imports nothing of the connection's. The adapter keeps the
    connection and its engine cache.
  - The native side: `aiEndpointChat.ts` and `@hackbuild/chat` are bundled as `ai_endpoint.js`,
    run in QuickJS with one runtime per connection on its own thread. The host supplies:
    - `fetch`: ureq, the body handed over read by read;
    - a streaming `TextDecoder` that holds back a split character and drops a leading BOM;
    - `URL`'s host, from the `url` crate.
  - The seam is `latch_net::chat::host`, because latch-net can't depend on latch-code.
    `latch-cli` plugs the chat in through `LiveNet::with_chat`.
  - A dialled endpoint is connecting until the next frame starts. Then it is connected if it has
    a URL and a model, an error if not (`doConnect`).
- **Findings about the harness:**
  - **Leak between node types.** In a whole-suite recording, LLM's stories started on what LLM →
    JSON's had left. Node ids repeat across node types (`net-0`, `grid-0`), and the harness reset
    was only Stop, which keeps chat states, as the app does. Recording one node at a time hid
    this. Fix: `freshNodeState` stops, then garbage-collects every lifecycle with no node left.
    The whole suite now replays exactly.
  - **happy-dom's Event constructor reads `performance.now`** (it fired on the abort event). The
    recorder now ignores reads from there.
  - **The chat engine binds `fetch` when it is made**, and the adapter caches the engine. So the
    adapter recorder stubs fetch once per case and routes each request to the turn that is
    running.
- **Checked:**
  - **LLM and LLM → JSON:** 19 sabotages; 16 caught at once. Stop now has unit tests (ChatRuns'
    stop and gc). The temperature default now has a story frame. One mutant can't be caught:
    Loading and Generating both read as `generating`.
  - **AI Endpoint replay:** 14 cases, 18 replies, all exact, including:
    - bytes that aren't UTF-8;
    - a BOM split across reads;
    - a refused schema staying off;
    - Anthropic's events;
    - a key scrubbed from a 401.
  - **AI Endpoint sabotages:** 9 caught by the replay, and 2 on the abort paths caught by unit
    tests.
  - **End to end:** `live_ai_endpoint.rs` runs both nodes through the binary against a streaming
    server.
  - **Gates:** full replay, clippy, fmt, `eslint .` and vue-tsc are clean.
- **Not native:**
  - A picture sent to an endpoint: LLM's Image input needs a JPEG encoder, as
    `canvas.toDataURL('image/jpeg')` makes. Image Captioning and Vision-Language on an endpoint
    (`ask`) need the same.
  - Character Chat, which needs its character wasm and assets.
  - Agent: it edits its own flow and asks the person before each change. It belongs to the
    editor, so it is a browser-only candidate.
- **Next:** the in-page models (I) need ort, the ONNX exports and the asset contract, all his
  calls. Work that needs no call from him:
  - Scene Morph: the flow's saved scenes, applied through native overrides.
  - Thermal Printer: its protocols in `printerProtocols.ts`. Needs his hardware check after.
  - The image path to an endpoint, once we agree how close to Chrome's JPEG it has to be.
- **Waiting on him:** as before, including §4 item 10 (bellowsjs 1.0.0 and the C++).

## 2026-12-16 (late morning): the bellows-theory timing nodes; recording past a thrown frame (branch `rust-rework`)

- **State:** G's first step is done. Scale Quantize, Chord, Progression, Arpeggiator, Melody
  Walk, Cellular Rhythm, Chord Detect and L-System Melody are native, replaying their vectors
  exactly (12,000+ frames). 239 of 408 nodes; still 24 of 107 shipped flows, since the flows they
  feed also need audio, but Bellows Instrument would now complete 5. Commits cc7174ff, b1787341,
  253f73f1, not pushed when written.
- **The pieces:**
  - The C++ bellows is the DSP only; the theory exists only as bellowsjs's TypeScript. It is
    ported as `latch-nodes-pure/src/bellows/`, one file per bellowsjs source file (prng, notes,
    scales, chords, voicelead, progressions, markov's melody helpers, lsystem, automata, arp),
    and `timing/theory.rs` is the app's `bellowsTheory.ts` (`getScale`) plus the `clamp` the
    node files share.
  - Numbers stay JavaScript's, because the nodes hand bellows raw control values: a root of 1.5
    gives fractional pitch classes and an `undefined` In Scale; `SCALES['constructor']` is
    `Object.prototype`'s, gets past bellows' checks and throws on the next array method, worded
    as the minified bundle words it (`s.slice is not a function`); a string transpose
    concatenates; `Object.keys(CHORD_TYPES)` puts '6', '7', '9', '11', '13' first, which decides
    Chord Detect's ties.
  - L-System Melody keeps 4096 units of the grown string, so the port counts each generation's
    length (throwing where V8's `join` would) and writes only the kept prefix, never building a
    string a rule like `A=AAAA` blows up.
- **Two findings about the harness:**
  - `getScale` caches by `${root}|${name}`, so a numeric root and the same digits as a string
    share an entry: `'0'` (which throws as a note name) reads what an earlier `0` built,
    anywhere in the process. Recordings depended on node order; the stories' `prepare`
    (`__loadTheoryForTest`) now empties the cache. Left as it is in the app (no option offers a
    numeric root).
  - The grid ended a case at its first throw, and the replay stopped to match, but the engine
    runs a node again the next frame on the state the throw left. Each grid frame now has its
    own `try` and the replay goes on past a recorded error: 505 frames in 16 nodes now follow an
    error, all exact. The network stories still stop at a throw (their nodes rarely throw).
- **Checked:** 8 of 8 sabotages caught (CHORD_TYPES order, NaN seed equality, Cellular Rhythm's
  skipped Reset read, Melody Walk's rng swapped before a refused rebuild, inherited scale names,
  the 4096 cut, controls clamped as numbers, Progression's reset). Two were missed at first and
  led to the harness change and a story moved onto a clock edge. Full replay, clippy, fmt,
  `eslint .`, vue-tsc clean.
- **Next, and a question for him:** the rest of G is audio (N6). Starting it showed the app's
  bellowsjs 0.5.2 plays TypeScript DSP; the C++ that native FFI would run is what 1.0.0 boots
  on. So G waits on two of his calls (the remaining plan, §4 item 10): the app on bellowsjs
  1.0.0, and vendoring bellows' C++ (or a submodule). Meanwhile: I's endpoint path (the LLM
  nodes' "Your endpoint" engine over an AI Endpoint connection in `--connections`).
- **CI:** the mac-arm64 Electron build was cancelled on the last three runs without starting
  (no runner in 15 minutes): GitHub's macOS queue, not the code. Every test job passed.
- **Waiting on him:** as before, plus §4 item 10.

## 2026-12-16 (morning, later): Canvas 2D E.5, the overlays drawn by the renderer (branch `rust-rework`)

- **State:** the CANVAS2D plan is done. With `--features gpu` (and `window`), Text Overlay and
  Tracking Overlay now draw: `latch run --png` and `--window` show their pictures. Node and flow
  counts unchanged (231 of 408, 24 of 107): the overlays were already native, drawing nothing.
- **The pieces:**
  - `latch_canvas::Canvases`, a host's canvases without the GPU: surfaces by id with their
    owners and textures, the one `Fonts` (loaded at the first canvas that draws or measures,
    ~230 ms), and the sources: a `drawImage` naming another canvas's texture draws that canvas
    as it stands (`drawableOf`); anything else is the host's to read back.
  - `latch-gfx`'s renderer implements `Gfx::canvas_*` on it. A render target or upload a canvas
    draws is read back and flipped top first (`renderToCanvas`); a canvas uploads flipped and
    unpremultiplied (three's canvas texture: linear, clamped, no mipmaps). `put_texture` and
    `read_texture` are now shared with `upload` and `read`.
- **Checked:** unit tests on both sides (chained canvases, host sources, orientation both ways,
  resize, free); 4 of 4 sabotages caught. By eye: muse-brain-states with a typed caption, the
  native PNG beside the app's own overlay canvas taken from Chrome: same box, glow and text
  placement; glyphs a little lighter natively (Core Text's smoothing, as in E.4).
- **Not done:** Tracking Overlay's pictures need MediaPipe's landmarks, which nothing native makes
  yet, so only its logic and raster are checked, not a flow. Colour emoji still draw nothing.
- **Next:** the remaining-work plan (`RUST_REMAINING_2026-12-15.md`): with E done, what the flows
  wait on next (3D, the asset contract and the camera are his decisions).
- **Waiting on him:** unchanged.

## 2026-12-16 (morning): Canvas 2D E.4, text, measured and drawn as Chrome does (branch `rust-rework`)

- **State:** node counts unchanged (231 of 408, 24 of 107 flows). The overlays' text is ready in
  `latch-canvas` but drawn by no host until E.5. Commits:
  - 8651f52f, the Chrome text table (`native/defs/canvas-text.json`: 111 font strings, 275
    measures, Chrome 150 on macOS) and the `font` shorthand;
  - 5c2f88d2, fonts, shaping, metrics and `fillText`;
  - bbeea1aa, four text pictures in the pixel table;
  - the docs commit after them.
- **What `latch-canvas` gained**, by concern:
  - `font`: the `font` shorthand as Chrome reads it (cssparser's tokenizer).
  - `fonts`: `Fonts`, the system's faces (fontdb), a family list resolved as Chrome on macOS
    resolves it (the generics measured), CSS face matching, variable faces at the weight and
    size, Skia's synthetic bold, and Core Text's fallback by the primary face's class and
    script. Tables are read from the file per table (Apple Color Emoji is 180 MB). Elsewhere it
    takes fontconfig's generics, unmeasured.
  - `text`: a line split by bidi, script and face, shaped by harfrust 0.16 as Blink drives
    HarfBuzz, with Blink's `TextMetrics` and the glyphs' outlines for `fillText`.
  - `Surface::apply` and `measure` take `&mut Fonts`, which a host keeps (loading the system's
    faces takes about 230 ms).
- **Why not cosmic-text** (the plan of record named it): its harfrust 0.2 drops a variable face's
  GPOS deltas (bold SF's kerning was off), and its fallback, layout and rasterizer aren't Blink's.
  Its parts are used directly instead. Recorded in the plan.
- **Checks:** every measure exact but the ink's box, within 1/4096 px (Chrome reaches it through
  Core Text's variable outlines in single floats); the font grammar exact but viewport units and
  `calc`. Text pictures: layout agrees, edges bounded. Core Text's font smoothing makes glyphs
  ~0.3 px fatter a side, and Skia's mask gamma depends on the text's colour; Chrome on Linux
  does neither. Off macOS both text checks print that they skip. 6 of 6 sabotages caught (a
  pixel's shift, unrounded advances, the mono fallback, the taller Mac fonts, the small-font
  rule, `larger`). clippy, fmt, eslint and the table guard clean.
- **Not ported:** drawing colour emoji (measured right, drawn as nothing), synthetic oblique,
  `font-stretch` (normal-width faces are taken), `direction`, `letterSpacing` and the text
  settings no overlay sets. The Core Text probes are in `docs/agents/spikes/coretext-2026-12-16/`.
- **Next:** E.5, surfaces in the wgpu renderer (`latch-gfx`, feature `gpu`): keep a `Fonts` in
  the host, read a texture source back, apply the ops at publish, upload with `flipY`; then
  `latch run --png` on muse-brain-states.
- **Waiting on him:** unchanged.

## 2026-12-16 (early): Canvas 2D E.3, the raster, checked on pictures from Chrome (branch `rust-rework`)

- **State:** node counts unchanged (231 of 408, 24 of 107 flows); the overlays still draw no text
  natively. Commits:
  - b098ca37, CSS colours as Chrome's canvas reads them (455 cases, 0 wrong);
  - f99e3f4e, `latch-canvas`'s `Surface`: the drawing state, paths, shadows, compositing, images;
  - f6d37542, the pixel table and what measuring it changed.
- **What `latch-canvas` is now** (layer 3 of the CANVAS2D plan), modules by concern:
  - `state`: the drawing state and each setter's rules from the standard (ignored values).
  - `path`: the current path; arcs sweep as Blink's `AdjustEndAngle`.
  - `coverage`: each pixel's coverage by a path, the exact area, nonzero. A stroke is the
    outline tiny-skia's stroker makes, filled.
  - `blur`: shadows' Gaussian. `blend`: the four non-separable modes. `color`: CSS colours.
  - `surface`: the ops in order onto a tiny-skia pixmap. tiny-skia only composites and samples
    images.
  - `latch_core::canvas::Op::from_value` reads an op back from its log form.
- **The Chrome table:** `native/defs/canvas-pixels/`, 56 cases (`tests/chrome/canvasPixelCases.ts`),
  PNGs with their source images, 388 KB. `tests/pixels.rs` compares premultiplied pixels: within
  2, except the listed pictures with edges, each with its bound and why. A listed picture that
  comes into line fails until it's taken off the list. `chromeTables.test.ts` fails on cases
  changed without a new recording.
- **What measuring Chrome 150 on this Mac settled** (details in the plan, step 3):
  - Edges can't be matched pixel for pixel. Chrome (Graphite) anti-aliases rects and circles
    analytically and other paths with 4× MSAA, and other GPUs differ. Exact area is what both
    approach: each picture's total coverage agrees to within 1% of an edge pixel.
  - tiny-skia's own AA quantizes to quarters and draws 1 px strokes as hairlines without joins
    (missing corners). Its `clip_color` tests the wrong channel (hue/color 20 levels off).
  - Shadows: σ = blur/2 capped at 128; kernel weights integrated over each pixel; the shape's
    drawn alpha. All shadows are within 2, small and huge blurs included.
  - `clearRect` isn't anti-aliased. Images at whole-pixel rectangles are exact, scaled up or far
    down. `drawImage` at fractional edges isn't matched (Chrome AAs two edges and snaps two);
    no node draws one.
- **Checks:** latch-canvas's unit tests and the pixel check pass; 24 of 24 sabotages caught (one
  equivalent arc branch rewritten away, with a test of where a long arc ends); clippy and fmt
  clean; eslint clean on the new TS. CI's last failure was a macOS arm64 runner never acquired
  (every code job passed).
- **Next:** E.4 text (the font shorthand, families and widths measured in Chrome), then E.5
  (surfaces in the wgpu renderer; `latch run --png` on muse-brain-states).
- **Waiting on him:** unchanged.

## 2026-12-16 (late night): Canvas 2D E.1–E.2, the overlays; EEG Classify, completing Muse Brain States (branch `rust-rework`)

- **State:** 231 of 408 node types native (+3), 24 of 107 shipped flows (+1, muse-brain-states).
  Commits:
  - a3ba9144, the plan `CANVAS2D_2026-12-16.md`;
  - de2a3120 and b0057735, the overlays;
  - aed6c52f, their docs;
  - c21c6b69, EEG Classify.
- **Canvas 2D, E.1 and E.2** (the plan's three layers: calls, nodes, pixels):
  - *Recording (E.1).* A node's 2D canvas is recorded as the calls it makes. `fakeCanvas.ts` logs
    every call and property set. Each upload is one `gfxCanvas` entry with the texture it became.
  - `measureText` answers by formula: UTF-16 length × px × 0.6. px is the first `px` word that is
    a finite, non-negative number. An invalid font is ignored, as the browser ignores it. Layout
    therefore replays exactly, and real glyph widths are left to the raster.
  - *Nodes (E.2).* `latch_core::canvas::Canvas2d` hands the calls to the host in order
    (`Gfx::canvas_*`). `latch-gfx` has `overlay` (`overlayCanvas.ts`), `text_overlay` and
    `tracking_overlay`. The skeletons come from `native/defs/landmarks.json`, so both sides read
    one table.
  - Both overlays replay exactly. Natively they draw nothing yet: pixels are E.3 (the
    `latch-canvas` tiny-skia raster, with a table recorded in Chrome), E.4 (text through
    cosmic-text, widths checked against Chrome's) and E.5 (surfaces in the wgpu renderer).
- **EEG Classify, its own port:**
  - The classifier is `hackbuild-biosignal`'s core, a git dependency pinned to the commit npm
    0.1.2 was built from. It is MIT, has no dependencies, and is the Rust the app runs as wasm.
  - It builds with overflow checks off, because the release wasm wraps.
  - What the package's TypeScript does around the core is ported in `eeg::biosignal`:
    - `Float64Array.from`, with V8's errors;
    - the model import, in wasm32's saturating casts and wrapping arithmetic;
    - a core panic becomes "unreachable", as a trap does.
  - `eegSession.ts` is ported literally as `eeg::session`; V8's typed array length errors are
    `eeg::typed_len`.
  - `BAND_SETS` is a plain object, so the band-set keys every object has are ported too.
    `toString` and the like are functions, and Train fails with what their `length` makes it
    say.
- **Two harness additions:**
  - *Presses are recorded.* Train, Record and Clear reach the executor through `takePress`, not a
    wire. Each frame's waiting presses are recorded as `presses` and replayed through
    `EdgeState::press`, which `Ctx::trig` takes before the edge, as the app does.
  - *Net stories run `prepare`,* as the grid and the flows recorder already did. The biosignal
    wasm loads from disk for every test (`tests/setup.ts`), not only in the node's own test.
- **Checks:**
  - 3874 frames are exact: the unit test, the grid, and 16 stories. The stories cover training
    with and without folds, every band set and its edge keys, 19 broken or hand-made saved
    models, readers that change mid-take, message timing, the hop, and a window too long for an
    array.
  - The shipped Muse flow replays 600 frames exactly.
  - Whole suite: vitest 6064 tests pass while recording; the native replay of that fresh full
    recording passes (`cargo test -p latch-nodes`: nodes, flows, semantics, services). eslint over
    the repo and the typecheck are clean.
  - `tests/` isn't type-checked by CI or `npm run typecheck`, and under `vue-tsc` it has 929
    errors, older than this branch's harness. The harness's files (`tests/helpers`,
    `tests/unit/vectors`, `tests/chrome`) are clean: the vector tests' fake output was typed too
    narrowly, and is now `FakeNet`. Worth a CI step of its own one day.
  - Sabotages: 26 of 29 caught. The 3 that survive change no output:
    - the hop counter on a new classifier, which has no last answer to reuse;
    - `trainedAt` −0 against 0, which `!==` treats as equal;
    - the core's fold-shuffle seed, which only renumbers folds of one take each.
- **Not emulated, documented in the code:**
  - After a wasm trap the browser's core instance stays broken; native carries on.
  - Native refuses a typed array past 2^28 elements ("Array buffer allocation failed") where V8
    might manage. Only a hand-edited model asks for that much.
- **Disk:** 24 GiB free now.
- **Next:**
  - E.3, the raster: `latch-canvas` on tiny-skia, and a Chrome table of shapes, paths, gradients
    and composites.
  - Then E.4 and E.5. Text-overlay is in 15 flows, though each also waits on something else.
  - Every flow left that waits on a single port waits on one of his calls (ICU, a model, DMX, the
    camera).
- **Waiting on him:** unchanged (B.2 DMX, the asset contract and PNGs, decision 3, ICU, camera,
  CI libs, the browser-only proposal, the Store decision, hardware checks, PRs #34–#37,
  `native/mutants.out`).

---

## 2026-12-16 (night): HTML Select, checked against Chrome (branch `rust-rework`)

- **State:** 228 of 408 node types native (+1), 23 of 107 shipped flows (unchanged; no shipped
  flow uses HTML Select). Commit 7d272d77. RUST_REMAINING §1 re-measured (it still said 205).
- **A new crate, `latch-html`**, so the pure nodes don't carry a parser. Its parts:
  - `dom.rs`: the page, built by html5ever (the HTML standard's parser) the way Chrome's
    `DOMParser` builds it: scripting off, template contents kept out of the tree, and no form
    association by the parser. Chrome skips that in a document with no frame, so a control's form
    is its `form` attribute or the nearest form around it. Measured, not assumed: with a
    `<form>` opened inside a `<table>` (the parser leaves it empty), a checked radio in the table
    and one after it share a group in Chrome (only the second stays checked), so the form owns
    neither.
  - `state.rs`: what each state pseudo-class matches in a parsed page (`:checked`, `:default`,
    `:disabled`, `:read-only`, `:placeholder-shown`, `:lang`, `:dir`, …), following Blink. For
    example: the last selected option wins, the first non-disabled option is selected with display
    size 1, a radio group is (form, name), and `:dir(auto)` is the first strong character.
  - `select.rs`: Servo's `selectors` (Firefox's matcher), told which pseudo-classes and
    pseudo-elements Chrome accepts, so the same selectors are rejected.
  - Not ported: constraint validation (`:valid`, `:invalid`, `:in-range`, `:out-of-range`). It
    fails with "can't be matched outside the browser" instead of guessing.
- **A new kind of truth: a table recorded in Chrome.** happy-dom isn't Chrome (different parser,
  different selector engine), so its recordings can't say what HTML Select does.
  - The cases live in `tests/chrome/htmlSelectCases.ts`.
  - `tests/chrome/htmlSelect.ts`, run in the app's console on a dev server, puts each through the
    app's `selectHtml` and posts the answers to `tests/pixels/receiver.mjs`, which writes
    `native/defs/html-select.json` (committed, so CI needs no Chrome).
  - `tests/unit/native/chromeTables.test.ts` fails while the table was recorded from other cases
    than the file's. `latch-html/tests/chrome.rs` checks every case.
  - Result: 508 cases from Chrome 150, 500 exact. The 8 that differ are listed in `KNOWN` with
    reasons, and the test fails if one stops differing:
    - constraint validation (6);
    - an `s` flag inside `:is()`: Chrome drops that one selector from the forgiving list, native
      rejects the list;
    - a button opened inside a button: Chrome 150 nests it, html5ever closes the first as the
      standard says. I found no change to the standard. Worth a look if Chrome's parser changes.
  - The node's unit test and stories are still recorded in happy-dom, on pages both read alike,
    for the wiring (memo, wired over typed, no page): 458/458 frames exact.
  - The pattern is in native/README ("How the two sides stay one behaviour"). Use it for any
    other node whose truth is the browser's and not the app's code.
- **An app-side change on this branch:** `selectHtml` gives an invalid selector one message,
  `'<selector>' isn't a valid CSS selector`, instead of the engine's. The engine's wording
  differs between Chrome, Firefox and happy-dom (and names `Document`, `HTMLDocument` or
  `Element` by engine), so the Error output was never the same twice. Native says the same.
- **Licences:** html5ever is MIT/Apache. `selectors` and `cssparser` are MPL-2.0, file-level
  copyleft like `serialport`, already in the tree: using them unmodified is fine for a closed or
  open binary. Changing their files would mean publishing those files.
- **Checks:**
  - Sabotages: 13 of 13 caught. One needed new cases: `:read-only` on SVG and MathML inside an
    editable `div`, without which dropping the HTML-only rule passed.
  - Whole suite: vitest 574 files; native replay of a fresh full recording, all 40 test binaries
    pass. eslint over the repo, typecheck, the tests' typecheck.
- **Next:** E, Canvas 2D, with text-overlay first. With eeg-classify (pure,
  `@hackbuild/biosignal`), it completes muse-brain-states, whose only other blockers those are
  (24 of 107). It is a Muse flow, and Muse is native. Then tracking-overlay. The bellows-theory
  nodes complete no flow until audio (every flow with them has audio-output). The design note
  comes first: `docs/agents/plans/CANVAS2D_2026-12-16.md`.
- **The disk is short:** 4.8 GiB free, down from 8.3 GiB this afternoon. None of it is build
  output (cargo targets are cleaned). It's Chrome's cache (4.9 GiB), Messages (2.4 GiB) and App
  Translocation (1.8 GiB). A full native build needs about 4.4 GiB, so I build single crates
  until he frees space.
- **Waiting on him:** unchanged from the last entry (B.2 DMX, the asset contract and PNGs,
  decision 3, ICU, camera, CI libs, the browser-only proposal, the Store decision, hardware
  checks, PRs #34–#37, `native/mutants.out`).

---

## 2026-12-16 (evening): Schedule; the code nodes' `Date` in the frame's zone (branch `rust-rework`)

- **State:** 227 of 408 node types native (+1), 23 of 107 shipped flows (unchanged). Commits:
  a9eff905 (the code nodes' `Date`), 173f2ec9 (Schedule), then docs.
- **The code nodes' `Date`** (closes the gap the last entry left open):
  - QuickJS's own local time reads the system's zone through `localtime_r`, in whole minutes and
    with its own reading of a skipped hour, and its `new Date()` read the system clock.
  - Now `latch-code/src/clock.js` (installed by `host.rs` into any runtime that runs node code or
    a library on dates) routes `new Date()`, `Date()`, the local getters and setters,
    `new Date(y, m, …)` and `toString` through the frame's clock and `latch_value::date`.
  - `latch_value::date` gained the local setters and V8's `toString` layout. That also fixed
    negative years, which V8 writes as `-0005`.
  - Checks:
    - The dates table now has setters and strings: 20,908 checks in 15 zones, none differ.
    - A new table runs one Function node's code in V8 and natively in six zones (getters,
      setters, constructor corners, subclassing, what kind of thing `Date` is): none differ.
    - Sabotages: 6 of 6 caught. One needed a new case: a subclass built with one argument.
    - A unit test has node code replace the builtins the shim uses (`Function.prototype.call`,
      the array iterator, `Date.prototype.setTime`, …), and dates still work.
  - Still QuickJS's: `Date.parse` and `new Date(string)` read a string without an offset in the
    system's zone, which is the frame's except under a replay's clock. Also the locale strings,
    which are the ICU question.
- **Schedule** (`latch_code::schedule`):
  - Times and sun events are Rust, on the frame's zone and the suncalc port.
  - Cron patterns run the app's own call. Croner's call moved into `services/time/cron.ts`,
    which `cron.entry.js` bundles with croner into `cron.js`. It runs in one QuickJS runtime on
    the frame's `Date`, so next times land where V8's do across DST changes and the error
    messages are croner's.
  - The bundle test now builds both bundles: `tests/unit/native/bundles.test.ts`,
    `npm run native:bundles` (was `native:formats`).
  - Checks:
    - Stories: 1,491/1,491 frames.
    - A new `_services/schedule.json` table holds its first frame in eight zones (New York,
      London, Lord Howe's half hour, Santiago's skipped midnight, Chatham, …), around each
      zone's 2026 clock changes: 1,200 frames, none differ.
    - Sabotages: 10 of 10 caught. One needed a new row: the place is rounded to 0.001°, which
      shows only when that moves a sunset across a minute (found: 66.00049°N on 5 July 2026).
  - Left out on purpose: the wake (the native engine isn't throttled while hidden) and the
    Fire now button (no editor natively). Its unit test is left out of the recordings
    (`skipFile`), as it mocks the runtime store Fire now reads.
- **App-side changes on this branch:**
  - `services/time/cron.ts` is split out.
  - `ScheduleWake.arm(at, now)` takes the frame's `now`, so a frame reads the clock once.
- **A recorder finding.** V8's `new Date()` reads its clock without `Date.now`, so recordings
  have no reading for it.
  - Routing it through `Date.now` in the recorder broke the BLE replays: the connection state
    machine reads `new Date()` for bookkeeping that never reaches an output. That change was
    reverted.
  - Instead, `Clock::new_date` gives a replay the frame's reading without counting it. Croner
    reads it once per `nextRun` and ignores it when given a start.
- **A testing lesson** (now in memory): restoring a sabotaged file with its old mtime makes cargo
  keep the sabotaged build. A "clean" run after a sabotage showed that sabotage's 8 differences
  until the file was rebuilt. Restore with a new mtime, then do one clean run.
- **Next**, with nothing blocked on him: html-select (html5ever plus Servo's `selectors`), then
  the bellows-theory nodes (bellowsjs is plain JavaScript, so maybe QuickJS as for the formats,
  or a port), eeg-classify, console. The coverage report's order of ports that complete flows is
  all hardware, ML or his decisions: webcam, MediaPipe, blob-track, Store, OpenCV, text
  generation, format-number (ICU), DMX.
- **Noticed, left alone:** `native/mutants.out` (a cargo-mutants report, 712 KB) is tracked in
  git since 8a30c07f, probably by accident. Untrack it and add it to `.gitignore` if he agrees.
- **Waiting on him:** B.2 DMX, the asset contract and PNGs, decision 3 (3D), ICU, camera, CI libs,
  the browser-only proposal, the Store decision, hardware checks (BLE, gamepads, the Pi), PRs
  #34–#37.

---

## 2026-12-16 (later): Date and time zones, Clock and sun times; formats, V8's sort, retrieval; the Pi build in CI (branch `rust-rework`)

- **State:** 226 of 408 node types native (+6), 23 of 107 shipped flows (+2: show-settings-yaml,
  light-painter). Commits: 69821390 (arm64 replay and Pi build in CI), e3a89739 (V8's sort),
  7cc0d4c8 (Retrieve, Vector Memory), 36bb64a4 (CSV, XML, YAML), dddcfa12 (parseInt per
  machine), 8d27c424 (flow recording waits for lazy libraries), 065aa588 (time zones), 8f190f0b
  (Clock), 4641983e (ICU's zone names), then docs.
- **The Pi (plan D, CI's part done):**
  - The Native Replay (Rust, arm64) job replays every vector on arm64 Linux and uploads
    `latch-linux-arm64`, a `latch` with `window` of about 10 MB, built on Ubuntu 22.04 (glibc 2.35).
  - The only architecture difference it met is V8's own. `parseInt` past 2^53, in radixes other
    than powers of two and 10, is a fused multiply-add on arm64 and not on x86-64.
  - The port already followed its machine. `parseint.json` now records `arch` and the check
    follows the recording.
  - Left for him: running it on a Pi.
- **V8's sort (`latch_value::sort`):** a step-for-step port of `array-sort.tq`, because an
  inconsistent comparator (NaN scores) leaves V8's TimSort order, which no stable sort
  reproduces. Checked on 707 arrays against Node; 15/15 sabotages caught.
- **Retrieve and Vector Memory** (`latch_nodes_pure::ai`): 324 and 934 frames exact. 8 of 10
  sabotages are caught; the two missed can't be seen by a flow.
- **CSV, XML, YAML** (`latch_code::formats`):
  - They run the app's own `services/data/formats.ts` and its libraries in QuickJS. No Rust
    parser reads `yes`, papaparse's typing or the libraries' error messages the same way.
  - The bundle is generated by `tests/unit/native/formatsBundle.test.ts` (`npm run
    native:formats`), with the licences in the app's form.
  - `latch-code` is now the crate for nodes that run JavaScript:
    - `js.rs` and `bridge.js` hold what the runtimes share;
    - `code.rs` holds Function and Expression;
    - `formats.rs` holds the formats.
  - Stories can `prepare` (load a lazy library). The flow recorder runs `prepare` too: CI caught
    show-settings-yaml recording YAML's loading frames.
- **Time zones (`latch_value::date`, `latch_core::TimeZone`):**
  - The design:
    - ECMAScript's Date algorithms over a `Zone` trait, with V8's own turns: whole minutes from
      `getTimezoneOffset`, and its bounds on `new Date`'s year and month.
    - The zone is jiff over the system's IANA database.
    - The `Clock` supplies it (`ctx.time_zone()`): the system's when running, the recording's
      when replaying. Vector files now note `timeZone`.
  - The check: `_semantics/dates.json` covers 16 awkward zones (DST gaps and overlaps, negative
    and half-hour DST, +5:45, Samoa's skipped day, the ends of the range). 6,554 checks; 12/12
    sabotages caught.
  - Two findings about the data:
    - V8 reads ICU's copy of the tz database and the port the system's, and they can be
      different releases. Casablanca differs (tzdata 2026f moves Morocco off +01 in September
      2026; Node 22's ICU has 2025b). A zone whose offsets differ is skipped by name; the check
      fails if UTC or more than a quarter of the zones would be.
    - Ubuntu 24.04 drops the old zone names that ICU still reports (`Asia/Katmandu`,
      `Asia/Calcutta`) into tzdata-legacy. `TimeZone::named` falls back through a table of the
      121 ICU names that tzdata keeps as links. It was checked against a database with all 121
      removed.
- **Clock** (`inputs/clock.rs`) and sun times (`latch_nodes_pure::sun`):
  - Sun times are a line-for-line port of the part of suncalc 2.1.4 the app uses. It matches a
    new `_services/sun.json` (`tests/unit/vectors/services.test.ts` → `tests/services.rs`)
    exactly: 15,732 days and places, to the millisecond.
  - suncalc never returns in V8 for dates near Date's range ends (its bisection can't get below
    an ulp). The port gives up after 1,000 steps. `Date.now()` can't reach those dates.
  - Clock replays 572/572 frames; 13/13 sabotages caught.
  - App side: the executor reads `new Date(Date.now())`, so stories set the time (`dateNow` on
    `runNode` and story steps).
  - Flows now run on a wall clock that is a fixed origin plus the frame clock (`dateOrigin` and
    `timeZone` in the file, `FlowClock` in `flows.rs`). With it Light Painter runs natively, its
    minute tick wiping the canvas: 3,000/3,000 outputs exact.
- **Found in the app (main, not fixed):**
  - `sunTimes`' cache key leaves out the zone, so after a zone change it keeps the old zone's
    times until the day or the place changes.
  - suncalc's hang (above), unreachable from the clock.
- **Open in the port:** the QuickJS code nodes' `Date` local time comes from QuickJS (the system's
  zone), not `ctx.time_zone()`. A replay made in another zone than the recording would differ;
  CI records and replays in UTC.
- **Set aside, and why:**
  - Store: needs his decision on host persistence and the async-load timing. My proposal is
    in-memory by default, with `--store <file>`.
  - html-select: needs html5ever plus Servo's `selectors`.
  - The bellows-theory nodes complete no flow until audio (N6).
  - eeg-classify and console.
- **Next:** Schedule. Its cron comes from croner 11, so there are two routes:
  - port croner, with a table of next runs as for suncalc;
  - or run croner in QuickJS with a `Date` backed by `ctx.time_zone()`, which would also close
    the code nodes' gap above.

  Its sun events are `sun::sun_event_at`. Then html-select and the bellows theory.
- **Housekeeping:** `cargo clean` freed 14.3 GiB (target had reached 14 GB, with 18 GB free on
  disk); now cleaned after each commit.
- **Waiting on him:** B.2 DMX, the asset contract and PNGs, decision 3 (3D), ICU, camera, CI libs,
  the browser-only proposal, the Store decision, hardware checks (BLE, gamepads, the Pi), PRs
  #34–#37.

---

## 2026-12-16: Window host audit and rework; the browser-only proposal (branch `rust-rework`)

- **State:** 220 of 408 node types native and 21 of 107 shipped flows, both unchanged. Commits:
  d7cffc1b (Mesh Warp), 0a18624f (window-host module, vsync), 12fd3818 (keys, clicks, wheel,
  placement), then docs.
- **Audit:** an independent agent read the window host, pointer, Key Input and the handle drags
  at dc44319f against the TypeScript.
  - The pointer core, the browser semantics, both nodes, the drags and `iMouse` matched.
  - There were no deadlocks.
  - Its findings, and what became of them:
    - **Mesh Warp panic (fixed):** it panicked when Grid shrank under a held point; the app
      writes past the end of the array and leaves holes. Native now grows the array as JS does,
      holes as `undefined`, which `grid_size_of` skips as `every` does. Two new stories record
      it from the app (3×3→2×2 and 4×4→3×3); 218/218 exact.
    - **Vsync (fixed):** each window presented on Fifo, so two windows waited out two vsyncs
      (measured: 240 frames in 7.8 s, 30 fps). Several windows now present Immediate, or Mailbox
      where offered (4.4 s); one window keeps Fifo. On a composited desktop Immediate doesn't
      tear.
    - **Fixed in `window.rs`:**
      - Escape in Main Output's window is the fullscreen view's: it leaves fullscreen, lets go
        of what the view held (`WindowHost::release_view`, keeping the mouse buttons, as a
        browser does), and Key Input never hears it.
      - An Output Window opened fullscreen stays so, as the desktop app's does; one opened in a
        window toggles with F or a double-click, and Escape leaves fullscreen.
      - A double-click is the second click's release, within 500 ms and 4 px, and a third click
        makes none. It used to be the second press, so the picture jumped under a held pointer.
      - A wheel notch adds 1 to `wheel`, as Chrome's 100 px per tick does. It was 0.33, because
        winit's LineDelta is a notch, not a line. A Mac line is 40 px. Off a Mac, Shift turns
        the wheel sideways.
      - "Another screen" means not the page's. A windowed Output Window there opens at 60 % of
        the screen, centred, as `windowFeatures` places it.
      - A second Main Output named pops out instead of acting as a second page.
    - **Documented, not fixed:**
      - no "press F" hint;
      - a press before the first mouse move isn't heard (winit has no cursor query);
      - pens read as mice;
      - screens are placed by their whole area, not the part free of menu bars;
      - Keep Screen Awake: a power assertion on macOS, `SetThreadExecutionState` on Windows; on
        Linux it depends on the compositor, so it waits for the Pi.
- **Architecture:** each concern has one owner now.
  - `latch_core::input` is only the `pointer.ts` port.
  - `latch_core::window_host::WindowHost` is what windows feed the flow (views, keys, open
    Output Windows), shared by the CLI's event handling, `LiveNet` and the renderer's slots.
  - The renderer sees a window only through `latch_gfx::gpu::WindowSlot`: open with a size,
    hidden or closed, and where its picture landed. A hidden (occluded) window skips presenting.
    `iMouse` comes from `Gfx::set_pointer`, which LiveNet calls at each frame start.
  - `window.rs` never calls winit with the host's state locked: an event's handler updates the
    state, lets it go, then acts (`Then`).
  - Docs: `window.rs`'s header lists the differences from the app; the README has a new
    "Pictures: PNGs and windows" section; plan C is updated.
- **Checks:**
  - fmt and clippy pass, default and with gpu/ble/gamepad/window features.
  - Every test passes, including the vector replay.
  - Sabotage caught 9 of 9 on the new rules, after two tests were tightened: the click test's
    "too slow" case inherited a count, and the release test couldn't see the buttons.
  - Two windows were run live and captured.
- **Browser-only proposal:** `docs/agents/plans/BROWSER_ONLY_2026-12-16.md`. It places all 188
  unported nodes:
  - 7 browser-only (xr-input, device-motion, location, screen-capture, emulator, agent,
    mouth-calibrate);
  - 3 editor faces as native no-ops;
  - 87 waiting on his decisions, each with a recommendation (3D, MediaPipe, the asset contract,
    encoders, OpenCV, ICU, text-to-speech, audio-code);
  - 91 native, planned by batch.
  - The shipped flows: 21 native now, 25 more once planned ports land, 18 split, and the rest
    behind his decisions (3D 20, the asset contract 11).
- **Needs his hands:** as before (mouse, keys, Escape, one window closed, a second screen), and
  the proposal.
- **Next:** D (the aarch64 cross-build in CI), then J (data parsers, store, retrieve,
  vector-memory, eeg-classify, console), then G's bellows-theory nodes.

---

## 2026-12-15 (night): The window host, pointer and keys (branch `rust-rework`)

- **State:** 220 node types native (Mouse & Touch and Key Input new); still 21 of 107 shipped
  flows (no gallery flow became fully native from these two; the 5 snippets using them need
  other nodes). Commits: ae389df9 window, 28d4c4b8 premultiplied over black, 3f9aaaaf input
  ports + handle drags, acecfca8 lints, 8b9bd45c window input, cd68833c Output Windows. Pushed
  through d15ff3c0. 8b9bd45c's CI failed: Mouse & Touch's own `node.test.ts` drives the real pointer with DOM events and CI records every test file, so it now calls `skipFile()` (d15ff3c0; the whole-suite recording replays exactly).
- **Plan C done** (bar the hand checks below). Usage, with a `latch` built
  `--features window`:
  - `latch run flow.latch --window` shows the first Main Output; `--fullscreen` fills the screen.
  - `--window sn-6,ow` (or the flag again) shows those outputs, each in its own window. Naming an
    Output Window is clicking its Open button: it opens where its controls say, F or a
    double-click toggles fullscreen, and the cursor hides after 2 s.
  - Closing a Main Output's window, or the last window, ends the run. Closing an Output Window
    closes only it, and its node's `open` goes false.
  - `--frames N` still stops after N frames; with a window the default is 0, which runs until
    closed.
- **Window host:** winit 0.30 and a wgpu 31 surface per window. The renderer keeps its instance
  and adapter so every window gets a surface. Each frame it presents letterboxed (`fit_rect` =
  `fitRect`), premultiplied over black as the app's `blitToCanvas` and black page show it.
  Checked by screenshots of single windows (`screencapture -l`, no prompt): Liquid Chrome
  upright and letterboxed; two windows with their own outputs.
- **Pointer and keys** live in `latch-core::input`:
  - `Tracker`, `normalise`, `shadertoyMouse`, `beginPointerFrame` (as `PointerFrame`) are ported
    from `services/input/pointer.ts`. `HostInput` holds one pointer view per window, and the
    browser's semantics are there, tested without a window: a press over the picture captures
    the mouse until the last button lets go; more buttons are chords (moves, not presses); wheels
    don't capture; a finger is captured by where it starts.
  - Main Output's window reports area `main-output`, an Output Window's `output-window`. The page
    pointer and Key Input's keys belong to Main Output's window only; an Output Window's keys stay
    its own, as the popup's do.
  - Synthetic focus key events are skipped; focus loss is `blur`. Space is `" "`, ⌘/Super is
    `Meta`, and the other names are winit's W3C ones.
  - `Net::pointer`, `page_pointer`, `hold_page_pointer`, `key_events` and `output_window_open`
    come from LiveNet's input. The renderer's `iMouse`/`u_mouse` read the output pointer, with the
    click frame begun in `set_time` as `setTime` does (a GPU test checks the click frame).
- **Node ports:**
  - Mouse & Touch replays 90/90 frames exactly, Key Input 239/239, Corner Pin 507/507 and Mesh
    Warp 206/206; Key Input's window listener
    is shared state (`ctx.shared`).
  - Corner Pin and Mesh Warp now drag handles: they pick with V8's `Math.hypot`, ported as
    `latch_value::number::js_hypot`, bit-exact on 2,016 pairs. libm's rounds differently at the
    pick radius: (0.0576, 0.0168) is 0.06 in libm and 0.060000000000000005 in V8, and a story
    holds that case.
  - Sabotage: 13/13 caught after two stories were added: a Deseret key for UTF-16 versus chars,
    and the hypot press.
- **Harness changes:**
  - The fake renderer's `iMouse` and click frame read the story's pointer, and the replay
    computes the same.
  - `runNode` hands a node its overrides as the engine does (`getOverrides(nodeId)`).
  - net/grid stories clear overrides and the handle claim per story, and the replay holds a
    node's own overrides across a story's frames.
  - Vector events: `pointer`, `pagePointer`, `keyDown`, `keyUp`, `windowBlur`; call
    `['pagePointer', hold]`.
- **Found on main, PR #37 (`fix-output-trails`, CI green):** the output windows and the
  fullscreen view `drawImage` without clearing, so translucent outputs smear frame over frame.
  The fix clears first, as the preview does. For him to merge.
- **Needs his hands:**
  - Move the mouse, click, drag a Corner Pin handle in edit mode, and type into Key Input in a
    window.
  - Close one Output Window while Main Output's stays open.
  - With a second screen, check `display: other`.
  - Scripting the mouse needs an accessibility permission, which I didn't ask for.
- **Not native yet:** Keep Screen Awake (`Net::screen_awake` is a no-op; macOS needs an IOKit
  power assertion). Output Windows don't reopen after closing (the app's button would).
- **Next:** the B.2 decision is his. Otherwise D, the Pi cross-build (CI can build aarch64
  without the Pi), or J's small remainder (the data parsers and store).

---

## 2026-12-15 (late): Pixel reads, projection, Output Window (branch `rust-rework`)

- **State:** 217 node types native; **21 of 107** shipped flows (neon-static, map-a-surface,
  two-faces-of-a-box, warp-a-curved-surface, two-projectors-one-picture new). Commits:
  c4d7494e Pixel Sort, 410d4825 Pixel At + Analyze Image, 3e0244ad Corner Pin + Mesh Warp, then
  Output Window.
- **Pixel reader host call** (`Gfx::reader`, `reader_read`, `reader_poll`, `reader_free`,
  `render_target`): the fake decides when a read lands (`gfxReadLate`) and what it holds
  (`gfxPixels`, else xorshift noise seeded from the texture's name) and logs the bytes; the
  replay hands recorded answers back and makes the same noise for flows; wgpu reads at once
  and hands over at the next poll. Analyze Image keeps luma as f32 (a story on the 2% cut-off
  catches f64).
- **Own overrides:** `Ctx::set_override`, `clear_override`, `commit_controls`; the engine applies
  them as the node returns, commits at the frame's end with data writes (the app's
  `commitControls` lands after the frame). Mesh Warp's grid-size resample uses them. The story
  runner drops them (Mesh Warp's output is the same each frame either way; resamples end their
  stories); `a_node_sets_clears_and_commits_its_own_overrides` covers the engine.
- **Handles aren't dragged natively:** no pointer until the window host (C). Corner Pin and Mesh
  Warp run as the app does with the pointer never pressed (`u_active` -1).
- **Output Window:** surface each frame plus `Net::output_window_open` (false without a window
  host; the fake's answer is scripted with `outputWindowOpen` and logged). Its Open/Close are
  actions, not run natively yet.
- **Harness notes:** `native/defs/probes.json` became `node-shaders.json` (every
  `compileFxMaterial` shader a node owns). net.test stubs the undo history and preloads the
  bindings store: Vitest's loader reads `performance.now()` when it fetches a module, which a
  lazy import mid-frame recorded as the node's.
- **Sabotage:** pixel sort 4/4, pixel reads 4/4 (after the f32 story), projection 9/9 (after
  grid `'0'`/`'-0.3'` stories for the `|| 3`), Output Window 2/2.
- **Flake:** `live_conduyt::latch_run_drives_a_conduyt_board_on_a_serial_port` failed once under
  a parallel load and passed 3/3 alone.
- **A.6 done:** declarations read as statements (tab, two on a line, split over lines), `bvecN`,
  `samplerCube` (blank black cube); Chrome pixel cases for the new forms and the four node
  shaders, all within 1/255 (run 2026-12-15 on a dev server at :5310 in this worktree).
- **A.4's rest waits on him** (LUT: asset contract; snapshot/texture-to-data: asset contract and
  PNG bytes). **B.1 done:** DMX Fixture native, 218 node types. **B.2** (DMX Out on a real
  interface) needs host serial options, a break and USB-id adoption: proposal in the plan, and
  his interface to verify.
- **Next:** B.2 if he agrees to the kiosk-style adoption, else C (the window host); coverage's next
  wins are all +1 (webcam, mediapipe-face/hand, yaml, blob-track, store, cv-*, format-number…),
  bellows-reverb +2.

---

## 2026-12-15 (evening): Audit of the visual ports, Color and Color Ramp (branch `rust-rework`)

- **State:** 16bb0405 had CI green. Since then: c0d28454 Color and Color Ramp, 9f6e60b8 two
  Shader fixes from the audit. 211 nodes, 16 of 107 shipped flows native.
- **Audit** (an independent read of shader.rs and frames.rs against the TS, plus my own of the
  shared pieces):
  - Shared pieces clean: `deleteRenderTarget` frees the same targets in the app, the fake and
    native; every versioned node type (audio-analyzer, bellows-workstation, conduyt-board,
    emulator, shader) has a migrate, so native's refusal of one without is unreachable today.
  - Feedback and Frame Delay match line for line.
  - **Fixed in Shader:** `Number(v) || 0` turns -0 into 0 (native kept -0, for floats, vector
    components and an int rounding to -0); and the app's parser takes a name at its first
    declaration even when that is a matrix it skips, so a later one (`#else`) isn't a uniform
    (native made it one). Both are in the stories now and the old code fails them.
  - **A main bug, left for him:** the app's Shader can't use an array uniform. Its parser drops
    the size (`ShaderPresets.ts` keeps no `count`), so the compile's test render hands three a
    number or a Vector3 for `float a[4]` / `vec3 a[8]`, and three's upload throws
    (`uniform1fv` overload, or `flatten` reading `toArray` of undefined): the node shows that
    error. Read in three's `WebGLUniforms.js`; not run in Chrome. Native renders such shaders
    (the first element set, the rest 0) and is left that way. The fake never fails a render, so
    the vectors can't see it.
  - **Native renderer gaps** (vectors can't see them; no shipped flow hits them): `to_vulkan`
    rewrites line by line, so two declarations on one line, one split over lines or a tab
    after `uniform` don't compile; `bvecN` goes into the uniform block as is (WGSL can't hold
    bool there); a used `samplerCube` is bound as 2D. Planned as A.6 with pixel cases.
  - Known and harmless: a node's own button press isn't `ctx.trig` natively yet; Rust frees a
    deleted node's material where the TS only drops it; Frame Delay's ring is sparse natively.
  - The stories have no Stop/Play/delete step, so dispose paths are covered only by flows.
- **Plan correction:** Color and Color Ramp were in A.4 by mistake; they're plain values (now
  `latch-nodes-pure/src/visual/`). A palette name an object inherits (`toString`) throws in the
  app; native throws the same message (V8 says `rgb is not iterable`, recorded). Four
  sabotages caught after a -0 story was added for one that wasn't.
- **A.4 re-sorted:** pixel sort is a multi-pass shader (like Feedback); the LUT needs a texture
  uploaded from the CPU and a `.cube` parser, its file path the asset contract; only pixel-at
  and analyze-image read pixels back (`probe.ts`, an async reader); snapshot and
  texture-to-data hand out `ImageData` and PNG data URLs, which need a native value for image
  data and a PNG encoder decision.
- **Next:** pixel sort, then pixel-at and analyze-image (a reader host call), then A.5
  (corner-pin +2, mesh-warp +1). Coverage's other single wins: yaml, store, csv, schedule,
  format-number (ICU), blob-track, analyze-image.

## 2026-12-15 (later): Shader native; 13 of 107 shipped flows run natively (branch `rust-rework`)

- **Commits:**
  - 19fad5ad Port Shader;
  - 801e8481 native migrations;
  - a9bc466f visual flows recorded on the fake renderer;
  - then the wrapping fix below.
  207 nodes.
- **Shader** (`latch-gfx/src/shader.rs`):
  - presets load and unload through the special outputs;
  - `parseUniformsFromCode` uses the app's regular expressions (`latch_value::regexp`), with
    labels, defaults and ranges from the name heuristics;
  - the compile key, one material per node, a failed key never retried;
  - uniform coercion per type;
  - the replay is exact (922 cases, 1558 frames), and 16 sabotages were caught.
  - The fake's `gfxCompile` log gained a fourth element (vertex hash, shadertoy, defs), so every
    fx node's vectors were re-recorded.
- **Migrations:** `Ported::migrate` and `Registry` carry a node's `migrate`, and the graph loader
  runs it on data older than the definition, as `migrateNode` does. Before this, such data was
  refused (`NeedsMigration`). It is checked over `native/defs/migrations.json`, which the app's
  own `migrate` writes. Every versioned ported node has one, except conduyt-board, which
  `fix_legacy_boards` handles.
- **Flows:**
  - The flow recorder drew visual nodes on the real renderer, which happy-dom can't create, so
    a Shader flow recorded only the WebGL error.
  - Each flow now gets its own fake renderer, and Main Output's surface and wake lock are
    no-ops there.
  - The native flow replay uses the same bookkeeping.
  - The 7 flows that Main Output with Shader completes match natively: ink-mandala,
    lfo-kaleidoscope, liquid-chrome, pop-halftone, shader-output, signal-decay,
    touch-the-light. Some outputs are within float tolerance, as for every float node.
- **Pixels:** six Shader cases go through the real executor in Chrome: the starting code, plasma,
  every uniform type, raw mode with its own main, raw mode without one, and a sampler uniform
  beside a channel. All match the native renderer: plasma within 1/255, the rest exactly. A
  raw-mode sabotage was caught.
- **Wrapping:** native `hasOwnMain` and the declared-uniform test were hand-written
  approximations and differed from the app on odd input:
  - a `//` comment ending at `\r`;
  - `\uFEFF` and `\u0085`;
  - `uniformfloat u_x;`;
  - a declaration with no `;`;
  - a precision word with no type.
  Both now run the app's regular expressions. `native/defs/glsl.json` (140 cases: every
  preset's code bare and as Shader compiles it, plus edge cases) is written from the app's own
  functions, and two sabotages were caught.
- **Not done:** a custom vertex shader. No shipped flow has one; natively it fails with a clear
  error.
- **Then Feedback and Frame Delay** (`latch-gfx/src/frames.rs`, plan §3 A.3):
  - Feedback alternates two targets, feeding the last frame back as iChannel1; a resize or a
    `reset` edge drops it.
  - Frame Delay keeps its ring sparse (its length can reach 2^26 slots). A shorter delay frees the
    slots it no longer needs through a new host call, `Gfx::delete_render_target`, which the fake
    logs as `gfxDelete`.
  - Both replay exactly (6580 and 481 frames); 6 sabotages were caught.
  - Both presets were already in the pixel corpus.
  - echo-tunnel, hardware-sketch and restless-shapes now run natively: **16 of 107**.
  - hardware-sketch showed that the app's per-session flow token (`flowOfNode.ts` `tokenOf`) is
    drawn with `Math.random` the first time a CONDUYT Board looks up its port. That is host
    bookkeeping, so the flow recorder now leaves draws made inside `resourceKey` and
    `resourceAlive` out of what it hands the native engine.
- **Next:** the CPU pixel reads (A.4: pixel-at, analyze-image, color, color-ramp, LUT, pixel sort,
  snapshot, texture-to-data). Then corner-pin and mesh-warp (A.5). Coverage's next single wins
  are webcam, mediapipe-face, output-window and corner-pin (+2).

## 2026-12-15: State, audit and the remaining work (branch `rust-rework`)

- **State:** HEAD a7c96ae2, CI green, 205 of 408 node files native. `main` hasn't moved since
  v1.20.1. PRs #34 (HTTP), #35 (OSC) and #36 (saved wires) are still open for him.
- **His questions, answered (2026-12-13), so the next session doesn't re-derive them:**
  - Browser speed: a finished Rust core would not make the browser app noticeably faster. GPU,
    audio and ML are already native or WASM there; the editor UI is untouched; the engine's own
    logic might gain 1.5–2× in WASM, minus boundary costs. The real gains are no GC stutter in the
    engine and the option of running it in a worker. Unmeasured; a WASM-vs-TS benchmark of pure
    flows is on offer.
  - Targets: macOS runs `latch` today. A Pi should, but it has never been built or run there,
    and N3's exit test ("an IoT flow runs on a Pi as one binary") is unverified. An ESP32 can't
    host the runtime (it needs an OS, TLS, QuickJS, a GPU stack); it stays a CONDUYT board a
    flow drives.
  - The unlock and business angles (author in the browser, run the same file anywhere: kiosks,
    Pis, servers, CI; hosted fleets, CLASP relay, kits, education, services) were discussed, not
    researched. A sourced market write-up is on offer.
- **Plan:** `plans/RUST_REMAINING_2026-12-15.md` sets out the remaining work against today's
  measurements:
  - 6 of 107 shipped flows run fully native (3 on 2026-12-11);
  - Main Output is in 78 of them;
  - Main Output with Shader completes 7 more, Feedback 2;
  - his open decisions are listed at the end.
- **Built since:**
  - d45aa64a: Main Output, through the host calls `Net::output_surface` and `screen_awake`,
    which the recorder logs;
  - 18922162: the engine applies special outputs (`_controlUpdates`, `_preset_code`) at the
    frame's end, and a subflow copy's write reaches every copy (Shader needs this);
  - f3da6223: the audit fixes below;
  - 7bdf7e4f: the flow recorder now has the flows store and the app's graph watcher, so a
    node's write to its own data lands as it does in the app. `native/flows/special-outputs.latch`
    drives every rule through Function nodes, whose returned keys become outputs. The native
    engine matches on all 1800 outputs, and four sabotages were each caught: timing, the
    code-enable rule, `nodeType`, arrays.
- **Next:** Shader (plan §3 A.2):
  - `ShaderPresets.ts` → `native/defs` (presets, `parseUniformsFromCode`,
    `injectUniformDeclarations`, the generated inputs and controls);
  - the fake tracks `compileShader` materials' uniforms;
  - a corpus of the shipped flows' GLSL through naga;
  - custom vertex code;
  - then record the 7 flows Main Output with Shader completes.
- **Recording note:** a full `npx vitest run` with `LATCH_VECTORS` failed two BLE stories while
  cargo was busy, and passed alone; record with nothing else running.
- **Audit (an independent read of the 35 visual ports against the TypeScript and
  ThreeShaderRenderer):** no divergence on any path a normal graph reaches.
  - **Fixed:**
    - Compiled shaders were never freed natively; `Gfx::free` now runs on Stop and delete, as
      `material.dispose()` does.
    - The renderer's size bookkeeping grew by one entry per resize; it now keeps the last 1024
      freed textures' sizes.
    - The fake let an effect material fail to compile. The browser's `compileEffectShader` only
      builds the material and three compiles at the first draw, so it can't fail; the fake now
      never does, and three stories lost a step that modelled the impossible case.
    - Docs said a host with no renderer behaves like a lost context. It doesn't: the browser has
      no such case (a page with no WebGL throws in the node), so it's native policy.
  - **A bug on main, not fixed:** `compileFxMaterial` (`registry/visual/shared.ts`) caches by
    render id alone. A node that changes type in place keeps drawing its old preset's shader
    with the new node's uniforms; this can happen when a running flow is swapped for one with
    the same ids. Native compiles the right one. It's rare, so it's left for him, not opened as
    a fourth PR.
  - **Not covered by recordings:** the visual GC freeing targets on delete (unit-tested only) and
    Stop→Play recompiles; both match on reading.
  - The renderer side (sizes, time, the frame counter, target lifetimes, `--png` file names)
    matches the browser on reading.

## 2026-12-12: N4 effect pass: 30 visual nodes native, drawn on wgpu (branch `rust-rework`)

648225e6 (the logic), fb12d186 and b79c485b (the renderer and the pixel check), ccf0e109
(`latch run` draws; `--png`). 200 nodes. Plan: `plans/N4_GRAPHICS_2026-12.md`, steps 1–4 built.

- **Logic, replayed exactly:**
  - Every node that renders one preset goes through `runImageFx`, now native in the new
    `latch-gfx` crate. That covers source sizing, generator sizes, uniform coercion per type,
    passes and their scales, compile errors and a lost context.
  - Nodes reach the renderer through `Net::gfx()`. `latch-core/src/gfx.rs` has the `Gfx` trait
    and `Targets`, the bookkeeping every host shares: a target per (id, w, h), a new size frees
    the old, `iFrame` per render, texture names `handle:texture#<id>/<n>`.
  - TS side: `tests/helpers/fakeGfx.ts` logs `gfxCompile`, `gfxRender` and `gfxFree`; stories can
    script `texture`, `gfxCompileFail` and `gfxLost`. The fake's textures are made with
    `Object.create`, since three's constructor draws `Math.random` for a uuid.
  - The grid now gives a texture input a 320×240 texture, so every effect renders under its
    control sweep. Selects also get 2, 99, -1 and 1.5.
  - `native/defs/presets.json` (43 presets, 48 stages) is generated, with a drift test.
  - The full suite was recorded and replayed with nothing differing; 15+ sabotages were caught.
- **Renderer (`latch-gfx --features gpu`, off by default):**
  - wgpu (Metal, Vulkan, GL, DX12). A stage is wrapped as the browser wraps it, then rewritten
    from GLSL ES to Vulkan GLSL for naga (`glsl.rs`: the uniform block, bools as ints, split
    samplers). The block is laid out from naga's reflection.
  - Texel row 0 is the bottom, as in GL, so passes chain and `gl_FragCoord` matches.
  - Every preset stage goes through naga's parser and validator in the default `cargo test`, so
    CI checks the rewrite without a GPU.
- **Pixel check:** `tests/pixels/chrome.ts` in the app's console writes Chrome's renders to
  `native/pixels/` (gitignored); `cargo test -p latch-gfx --features gpu --test pixels` diffs.
  - Result: 46 of 48 stages exact or within 1/255. Film Grain and Watercolor differ, as the
    spike found (their sin hash differs between ANGLE and Metal).
  - Sabotages caught: no y flip, nearest sampling, ints packed as floats.
- **`latch run`:** built with `--features gpu`, visual nodes draw frame by frame
  (`net::Offline`) or on the wall clock (`LiveNet::with_gfx`). `--png <dir>` writes every texture
  output of the last frame. A test pattern and noise through glow were checked by eye.
- **Gaps, recorded in the plan:**
  - Compiled shaders are never freed natively (fine for one `latch run`; an editor host needs a
    `free`).
  - The fake renderer drops the browser's `u_texture` size fallback. No preset reads
    `u_texture`, but `shader` and the effect nodes do, so the fake must take it first.
  - `iMouse` is 0 natively.
- **Effect materials (later the same night):** blur, blend, color-correction, displacement and
  transform-2d are native (205 nodes). They draw with shared `compileEffectShader` materials.
  - The fake logs each material's uniforms as WebGL takes them; the replay and wgpu share
    `latch_core::gfx::Effects`; `native/defs/effects.json` is generated, with a drift test.
  - Every host now takes `u_texture`'s size fallback.
  - The full suite was recorded and replays exactly.
  - Sabotages caught: inherited lookup keys, wired null, the size fallback, the passes cap.
    ToInt32 can't be seen through these nodes, so a unit test covers it.
  - Pixel check: 26 effect cases (every blend mode and displacement channel) match Chrome, 25
    exact and one within 1/255.
  - Transform 2D reads `pivotX`/`pivotY` but declares no controls for them, so only saved data
    can set them. The grid allows them by name.
- **Next:** `shader` (user GLSL; its materials need their state tracked for the size fallback,
  and `has_own_main` needs JavaScript's whitespace), then feedback and frame-delay.
- **His calls, unchanged:** lavapipe in CI for the pixel check, the sin-free hash, decision 3.

## 2026-12-12: Gamepad and Visual Gamepad native (branch `rust-rework`)

f31f708a (the port) and 007209cc (live). 170 nodes.

- **Contract:**
  - `Net::gamepads()` is `navigator.getGamepads()`: a slot per entry, each a `Gamepad { id,
    connected, buttons, axes }` or empty.
  - Stories script the pads (`{ gamepads: [...] }`, `{ gamepadsFail: [name, message] }`).
  - The fake logs each call with the list it gave, or what it threw (`['getGamepads', { ok } |
    { error }]`), and RecordedNet serves that list back.
  - The grid installs the fake too, so its generated cases list none, not the test DOM's.
- **`latch-net/src/gamepad.rs`:**
  - Both nodes, ported from `executors/gamepad.ts` and `services/input/controllerState.ts`.
  - The slot pick follows `pads[Number(sel)]`, so `''` and `-0` pick slot 0.
  - The deadzone keeps `Math.min`/`Math.max` NaN semantics.
  - The Visual Gamepad keeps raw values (an axis given as text stays text; `connected` is
    whatever `||` handed back).
  - Its `interactive` control is undeclared (the component writes `node.data.interactive`), so
    the grid's id check allows it by name.
- **Checks:**
  - Replays exact: gamepad 181/181, gamepad-visual 79/79, including cases from
    `off-type-inputs.test.ts`, found by recording the whole suite.
  - Sabotages caught: the tie rule, `||` coerced, `f64::min` for `Math.min`.
- **Live (`--features gamepad` on latch-cli, off by default; on Linux gilrs needs libudev):**
  - A thread owns gilrs and keeps the list: the Standard Gamepad layout, Chrome's id form
    (`<name> (STANDARD GAMEPAD Vendor: vvvv Product: pppp)`), stick y flipped to the Web's
    down-positive (gilrs normalizes to up), and the slot rule tested.
  - A smoke run here with no controller attached: it starts, lists none, exits clean.
  - A build without the feature says so once.
  - Still to do on his side: a real controller, to check the button order and the trigger
    values.

## 2026-12-12 (evening): live Bluetooth on btleplug (branch `rust-rework`)

Step 4 of `docs/agents/plans/BLE_ASYNC_GATT.md` (353b7302).

- **Build and run:** `cargo build -p latch-cli --features ble`, then
  `latch run <flow> --ble <name|id|address>` (it implies `--realtime`).
  - The feature is off by default: on Linux btleplug reaches BlueZ over D-Bus, which needs
    libdbus and pkg-config to build. Adding them to CI is his call.
  - A `latch` built without the feature refuses `--ble` with a hint.
- **Chooser:**
  - With `--ble` the radio scans from the start. Every chooser picks the named device once
    seen, if the node's filters (name, namePrefix, advertised services) would have let Chrome
    show it; it waits up to 10 s, holding the frame, as an open chooser does.
  - `getDevices()` lists the device too, so nodes bound to its id find it.
  - Ids are the system's (CoreBluetooth's UUID, BlueZ's address). The host prints the id when it
    first sees the device; a flow saved in the browser needs that id in its `deviceId` controls,
    until the devices file is decided.
- **`live_ble.rs`:**
  - Every GATT operation answers `Later`, from a task on a two-thread tokio runtime.
  - Services are discovered with the connect.
  - Errors are Chrome's (`bluetooth_error.cc`, read 2026-12-13); btleplug's reason goes to stderr.
  - Known differences, listed in the module doc: UUID order rather than handle order, no
    `optionalServices` SecurityError, manufacturer and service data filters not checked, no
    user-gesture check.
- **`ble/host.rs` (`Filed`):**
  - The bookkeeping shared with the engine's thread: tickets, first answer wins, the held-frame
    wait, listeners.
  - A dropped link fails the operations in flight on it (not a connect) and is heard once.
  - Pure std, so its tests run in CI without the feature. So do `ble/uuid.rs`'s
    (`BluetoothUUID` resolution, ported from the fake).
- **Lingering:**
  - A node going (Stop, deleted) hands its parked chains to the host (`Net::linger`).
  - `LiveNet` runs them between frames, and Stop's drain waits for them (`Net::busy`, at most
    3 s), as the browser's chains outlive their node. That's how a connect landing after dispose
    lets its link go.
  - Replays drop them, as before.
- **Not done: a real radio.**
  - Running `--ble` here would raise macOS's Bluetooth permission prompt for the terminal app,
    and the devices are his.
  - Checklist for him:
    1. `latch run flows/<a ble-device flow> --ble <HRM name>`: it connects and lists services;
       Ctrl-C lets go.
    2. Buzz: the init commands, then motors from an LFO.
    3. Muse: EEG at 256 Hz, with no notification loss compared to Chrome.
    4. Switch a device off mid-run: a drop, then a reconnect 2 s on.
    5. A name nobody advertises: "no '<name>' seen in 10 s".

## 2026-12-12 (evening): Bluetooth GATT off the frame (branch `rust-rework`)

Phases 1–3 of `docs/agents/plans/BLE_ASYNC_GATT.md` are done (18059af3 … 407c5495).

- **Harness:**
  - The fake takes `{ bleLatency: ms }`. A GATT call is logged `{ later: n }` when it's asked,
    and `['bleAnswer', n, …]` in the frame it lands in.
  - The runner holds a frame while a Bluetooth executor is still awaiting, running the fake clock
    on a millisecond at a time, as the engine's frame loop awaits each executor.
- **Contract:**
  - GATT calls return `Reply::Now` or `Reply::Later(ticket)`.
  - `Net::ble_answer(ticket)` gives what landed between frames.
  - `Net::ble_wait(&tickets)` blocks for the first of a set (a held frame).
- **Native (`ble/task.rs`):**
  - Each node owns a `Tasks` executor, and each chain is a Rust future. A chain makes its calls
    through its `Io`, and the executor makes them with the node's net (no unsafe).
  - `spawn` is an async call that isn't awaited: it runs at once up to its first late answer or
    sleep, then on at later frames' starts.
  - `block_on` is an awaited call: it runs within the frame, other chains going on as their
    answers land.
  - The adapter's connect, discovery, find, read, write, subscribe and disconnect are now async,
    await for await with the TS. That includes `doConnect`'s disposed-mid-connect branch (release
    and disconnect when the connect lands), which the synchronous port could never reach.
  - Chains report to their node through an inbox tagged with the adapter (the TS's `live()`).
    What settled at once is applied after the outputs; what landed during a held call, right
    after that call.
- **Stories:** slow-link stories for ble, ble-device, ble-characteristic, Buzz and Muse; all six
  BLE nodes replay exactly.
- **Sabotages:**
  - Caught:
    - `Reply::wait`.
    - The disposed-connect release.
    - The hold-landed inbox.
    - The Buzz init sleep.
    - Muse subscribe propagation.
  - Survived, and accepted as unobservable: the Buzz init loop's `_disposed` check. A disposed
    adapter's empty maps fail the send before any call, in TS too.
- **Main-side bug (TS, for him):** no BLE node is `deferred`, so these executors' awaits freeze
  every frame of the flow until the radio answers:
  - ble-device: the connect, the listing and disconnect (seconds).
  - ble-characteristic: subscribe and each write (a round trip).
  - The generic `ble` node: `requestDevice` (the whole graph stops while the chooser is open),
    the connect, and three round trips per changed value.

  ble-characteristic's connect and reads were already moved off the frame for this reason;
  the rest weren't. Native replicates the stall, faithfully.
- **Accepted approximations:**
  - Timers step per frame (as before).
  - In a held frame, a timer scheduled after the hold is scheduled from the frame's time, and a
    reconnect timer falling due mid-hold fires at the next frame.
  - Two chains settling in the same millisecond order by ticket, not by microtask depth.

  No story depends on any of these.
- **Live gap to close with btleplug:** a node disposed with chains parked drops them, so a
  connect landing afterwards would leave its link up. The live BLE runtime must let go of links
  nobody holds.

Next: phase 4. btleplug behind a `ble` feature (off by default), a runtime thread filing answers
and notifications for the next frame, and `latch run --ble <name|address>` in place of the chooser.

## 2026-12-12 (late night): Bluetooth audit (branch `rust-rework`)

I re-read each TypeScript original line by line against its port (the Buzz adapter and protocol,
BleAdapter's lifecycle, the bound-id paths), then the F32 value, the runner changes and the replay
comparison. Fixed in 381e00b8:

- **Bound `deviceId`:** read as the TS reads it (`?? ''`, then truthiness, `!==`,
  `getDeviceById`'s strict `===`), not stringified. `0` and `false` bind nothing, and a number
  is never paired. Native had bound `"0"` and would pair `7` with a device whose id is `'7'`.
  This applied to all four nodes with the control; they now share `ble::bound_id` and
  `Bluetooth::device_by_value`.
- **Buzz motors list:** read as `Number(x) || 0`, so `-0` becomes 0.
- **Replay comparison:** compares `Value::F32` bit for bit. It used to pass -0 as 0 and could
  never match a NaN sample.
- **Runner clocks:** the frame's clocks are installed before the timers advance, so a timer's
  callbacks and reactions never read the wall clock. A Bluetooth story can't set its own
  `perfNow`, because native stamps notifications with the frame time.
- **New stories:**
  - Buzz swapped mid-init, unbound in its last init sleep (the browser sends nothing more; the
    disposed adapter's maps are empty), and dropped mid-init (`handleBleDisconnect` ignores a
    drop while connecting; the next write fails).
  - Muse with a subscription refused.
  - All four nodes with falsy and numeric ids.
- **`Adapter::set_device`:** now states its precondition (one adapter per device). The swap
  handling I'd added was unreachable.

Checked and fine:

- Protocol helpers: `intensityToByte` (no coercion; NaN through the saturating cast),
  `extractJsonObjects`' rest rule, the `readCliEvent` chain, `hexToRgb`.
- Muse thresholds: `!==` on NaN resets the detectors each frame, as the TS does.
- DSP bits are input-independent (fixed angles and coefficients), and CI's Node records the
  same bits.

Accepted: timers step at frame granularity in both the harness and native. A browser runs a
30 ms chain between frames, but at 60 fps the difference is under a frame.

**Design finding:** every native GATT call answers within its frame, which live hardware can't
do without stalling frames. Plan of record: `docs/agents/plans/BLE_ASYNC_GATT.md` (latency in
the fake, `Reply::Now/Later`, resumable chains, then btleplug). That is next.

## 2026-12-12 (night): Neosensory Buzz and Muse EEG native (branch `rust-rework`)

Every Bluetooth node now runs natively: 168 nodes. Commits 44d79fab (Buzz), d6919d04
(Float32Array values), 342c34cd (Muse). All replay bit-exact: Buzz 4771 frames, Muse 255.

- **neosensory-buzz** (`latch-net/src/ble/buzz.rs`): the CLI over the Nordic UART. Four init
  commands 30 ms apart, motor frames sent on change and paced to 32 ms, pulses, the LED, and
  battery/button JSON split across notifications. Unbinding stops the motors before the link
  goes. A band without the UART falls back to any write characteristic.
- **muse-eeg** (`ble/muse.rs`, `ble/dsp.rs`): MuseAdapter, museSignal and EegAligner. The FFT
  and biquads round to f32 wherever the TS stores into a `Float32Array`, so Welch band powers
  match to the bit. Its biquad Q is the literal 0.7071, not 1/√2 (clippy allowed).
- **`Value::F32`**: a real `Float32Array` (recorder tag `$f32`; only numbers a float holds
  decode). CLASP sends one as an index-key map, as @clasp-to/core does; QuickJS gets one both
  ways. Only muse-eeg produces one today. A full record and replay of every node passed.
- **Runner changes, Bluetooth stories only:**
  - After advancing fake timers, settle promise reactions (the Buzz's init resumes from a
    timer). CONDUYT keeps its old timing.
  - `performance.now()` reads the frame's time all frame, events included (the Muse's blink
    refractory stamps notifications with it).
- **Adapter:** `Adapter::start_connect / connect_done / connect_failed` for adapters with their
  own doConnect. `write()` takes the response flag.
- **Sabotage that survives:** Q = 1/√2 (a ~1e-5 change to the filters no story hinges on).
  The warm-up survived at first and is now pinned by a clench at sample 212 after a reconnect.
- **Trap:** in a batch of sed-then-restore sabotages, cargo sometimes missed a rebuild and
  reported survivors. Re-run any survivor alone, with `touch` after the restore.

Next: live btleplug behind a `ble` feature (`latch run --ble`), then gamepad.

## 2026-12-12 (later): BLE Scanner, Device and Characteristic native (branch `rust-rework`)

- **`ble-scanner`** (`dde41867`): the chooser on the trigger's rising edge (filters as the TS
  builds them), and a bound device id found again every 2 s (by `Date.now`): granted this
  session, else via `getDevices()`. The session's grants live in shared `Bluetooth` state that
  outlasts Stop, as `BleAdapter`'s statics do; `BleAdapter.resetForTest()` clears them per story.
  482/482 frames.
- **`ble-device`** (`5766ba01`) on a port of `BleAdapter` + `BaseAdapter` + `ConnectionStateMachine`
  (`native/crates/latch-net/src/ble/adapter.rs`). Status moves are queued and drained after each
  call, where the TS listener ran. The reconnect timer fires at the node's first frame at or
  after its time, before that frame's device events. 478/478 frames. Sabotages
  (backoff cap, error cleared on reconnecting, no release on dispose) all fail.
- **Recording changes:** a fake BLE device's handle now carries its id (`ble-device#<id>`), so
  native compares it exactly. A story can wire a scripted device into an input as
  `{ $bleDevice: id }`, and the runner logs `bleKnown` with its name. `Net` gains
  `ble_get_devices`, `ble_services`, `ble_characteristics` and `ble_device_name`.
- **Main-side bugs the recordings show** (mirrored natively, for main):
  - The scanner's standard-service choices are bare 16-bit ids (`'180d'`), which
    `requestDevice` refuses with a TypeError, so filtering by any of them fails.
  - BLE Device: a device swapped while connected keeps the old `status`; services stay listed
    after a drop and after a connect whose listing failed; `serviceUUID` is read only when the
    adapter is made; a connect that fails after `gatt.connect()` keeps the link up.
- **Tried and reverted:** draining promise reactions after each fake-timer advance, as a browser
  does after a timer task. It moved a CONDUYT board's close-and-reopen a frame earlier than the
  native model has it. The runner is unchanged; worth revisiting with CONDUYT's close timing.
- **`ble-characteristic`** (`b8b640b1`): the profile parsers (`ble/profiles.rs`), reads, writes in
  every format, notification handlers, a bound id. 1271/1271 frames; sabotages (read result
  before the outputs, float32 as float64, the handler's format check, the subscribe throttle) fail.
  - It connects and reads off the frame (`.then`). BLE stories now settle after each frame, as
    CONDUYT stories do, so those calls are logged in the frame that began them whatever their
    promise depth. Without it, the connect's discovery calls landed a frame late but a read's
    second `getCharacteristic` didn't. Natively the chain runs at once and its result applies
    after the outputs (`After` in `characteristic.rs`).
  - A handler parses with the format it subscribed with, not the current control: changing
    Data Format later doesn't apply until it resubscribes. Mirrored; worth a note for main.
  - The fake reports a listener's exception (as a browser does) instead of throwing into the
    story, and logs `[uuid, properties]` for `getCharacteristic`.
- **Next:** `muse-eeg`, `neosensory-buzz`; then live btleplug.

## 2026-12-12: CONDUYT audit fixes, native bytes, BLE groundwork (branch `rust-rework`)

- **Audit of the native CONDUYT port** (one review agent, every finding re-checked against the
  code before fixing). Fixed, each with a test that fails when the fix is undone:
  - **Stop sent no cleanup** (`32a68b48`): Stop and deleting a Board dropped the port at once, so
    a moving stepper kept moving. Now each capability node's cleanup is queued and the board
    drains for up to 1.5 s before closing, as on the web. `Shared::busy` lets a live host keep
    pumping after Stop; `latch run` now stops the flow when it ends. Live test:
    `stop_sends_the_cleanup_before_the_port_closes`.
  - **One reply per frame on hardware** (`54f620b9`): the port was read once per frame, so a job
    of N commands took N frames. New `Shared::between_frames` / `Engine::between_frames`: the
    live host hands arrivals to shared state while it waits for the next frame. Replays never
    call it. Live test at 2 fps (was frame 5, now ≤ 3).
  - **Datastreams** (`f155254d`): bytes are bytes both ways; an empty bool or uint8 is
    `true` / `undefined` as `raw[0]` gives; a leading BOM is dropped as `TextDecoder` drops it;
    an empty pushed value no longer panics.
  - **Live serial EOF** (`a3f637f3`): a 0-byte read (the device gone) is a NetworkError now; it
    used to leave the board "connected" with every command timing out.
- **`Value::Bytes`** (`b1b74e65`): a `Uint8Array` natively, recorded as `{"$bytes":[…]}`. It reads
  as JS reads one: `String` joins with commas, `JSON.stringify` gives index keys, `u8[i]`,
  `length`. CLASP's BYTES values, CONDUYT's bytes datastreams and QuickJS code nodes carry it.
  Comparing the one frame that used to be skipped found to-string's `normalizeBytes` missing
  natively. array-join, array-unique and dispatch now treat bytes as an object.
- **Harness:** the net story runner swallowed every exception as a node error, so a story with a
  mistake (a frame going back in time) was cut short silently. Only node errors are recorded now;
  anything else fails. All 28 stories still pass.
- **Not fixed:**
  - Closing while still connecting: TS never touches the transport, so the port stays open and
    the next open fails. That's a TS bug; native closes. For main.
  - A stale servo/strip/screen id after a board swap mid-setup: native would send it to the new
    board; TS calls the dead device and nothing is sent. Rare; needs module ids tagged with their
    board.
  - Timers due in one gap fire with no settle between them, in native and in the harness
    (`advanceTimersByTime`). The browser runs microtasks between them. Fixing it means
    re-recording with `advanceTimersByTimeAsync`.
  - Baud error wording for odd values (negative, 0.5): Chrome's WebIDL messages are unchecked.
    Only reachable from a hand-edited file.
  - The audit also noted that the companion Board's own outputs aren't compared in capability
    stories, and that no story has two capability nodes on one board.
- **For main (TS bugs, his call):** close during connect leaves the port open; `ensureSetup`'s
  stale results still write module ids into the reset state; `close()` called twice starts two
  drain loops.
- **BLE groundwork:** Chrome's GATT name table (`latch-net/src/ble/gatt_names.txt`, from
  `bluetooth_uuid.cc`) and a scripted Web Bluetooth for recording (`tests/helpers/fakeBluetooth.ts`,
  wired into `fakeNet`). Every Web Bluetooth promise is logged with how it settled. The generic
  `ble` node talks to Web Bluetooth directly (not `BleAdapter`), so it goes first.
- **Next:** the `ble` node's stories, the `Net` `ble_*` contract and its replay, then the node;
  then scanner, device, characteristic, Muse, Buzz. Pushed at `a3f637f3`.

---

## 2026-12-12: CONDUYT natively (branch `rust-rework`)

- **What runs:** all twelve CONDUYT nodes (`latch-net/src/conduyt/`): the Board (`board.rs`,
  `board_node.rs`) and the eleven pin and module nodes (`capability.rs`). That makes 162 ported
  nodes. Every recorded frame replays exactly: 1,244 for the Board and about 160 for the rest
  across their stories. Commits: `b474f17c`, `f622f92d`, `04d95e0d`. CI was green on `b474f17c`.
- **How:** the codec is ported from conduyt-js (`wire.rs`), not taken from the `conduyt` crate,
  because the replay compares the browser's bytes and error wording. The queue, the 25 ms pin
  poll, the HELLO timeout, retry from error, the close's 1.5 s drain and the legacy pins follow
  `services/hardware/conduyt.ts`. Timers fire in the frame's pump at their own due times. The
  port is asked for at the Board's first frame (`Net::serial_request`; live, `--serial`).
- **Recording:** the real conduyt-js runs against a scripted board (`fakeConduyt.ts`). Pin and
  module stories carry a `board` companion: the Board runs first in each frame and its handle is
  fed in (`$handle` in the JSON, `handle:conduyt-board#id` natively, compared without the `#id`).
  The nodes' own `node.test.ts` mock the SDK or feed a stand-in board, so they skip recording.
  Breaking the poll period, the drain, a fatal read end, a strip fill, a datastream encoding or
  the OLED's line fitting each fails the replay.
- **Harness fixes:** sinon's fake clock floors whole milliseconds, so the net stories now advance
  it to the nanosecond (a 9.99999 ms step had left it 1 ms behind). The fake serial port nulls
  `readable` only after a fatal NetworkError, as Web Serial does. Stories settle the last story's
  Stop before the next begins, and every conduyt-js module is imported up front.
- **For main (not fixed, his call):** `shared.ts` says a capability node's cleanup runs when the
  node "moves to another board", but no node passes `attach` its cleanup. Unwiring a servo,
  strip, screen or stepper leaves it as it was; cleanup runs only on delete and Stop. Native
  matches the web.
- **Differences:** Stop dropped the port at once natively, where the web drains queued cleanup
  for up to 1.5 s first. Fixed in `32a68b48` (see the entry above). No recording covers Stop.
- **Live (`d64e16a7`):** `latch-cli/tests/live_conduyt.rs` runs Board, Digital Out and Analog In
  under `latch run --serial` against a stand-in board on a pty pair. Boards saved before data
  version 2 get `fixLegacyNodeData`'s `legacyPins` as the file loads (`flow.rs`), the first
  load-time migration native has.
- **Next:** BLE, then gamepad. Still waiting on him: PRs #35 and #36, the devices file, ICU.

## 2026-12-11 (late night): MIDI and serial natively (branch `rust-rework`)

- **What runs:** `midi-input`, `midi-output`, `midi-clock` (`latch-net/src/midi/`) and `serial`
  (`latch-net/src/serial.rs`): 150 nodes ported. **681 MIDI Clock and 290 Serial Port frames, all
  exact**, besides MIDI In/Out's below.
- **MIDI Clock:** `clock.ts` ported as is (ticks 150 ms ahead with their times, beats as those
  times pass, tempo from the ticks' spacing). It reads `performance.now()` again when it stops,
  as the TypeScript does. The engine-awake hold has no native counterpart (a run never pauses).
- **Serial Port:** on `Net` too (`serial_open/read/write/close`): the host opens and writes at
  once and keeps what the port said for the node's next frame. The fake (`fakeSerial.ts`)
  scripts the chooser, failing opens and writes, bytes and the stream's end. Natively a streaming
  UTF-8 decoder (WHATWG replacement) and the 64 KiB caps; the one documented difference is a
  surrogate pair split by that cap. Live: `serialport` 4.10 without libudev, a read thread per
  port; `latch run --serial <path>` is the port every Serial Port node's chooser picks (his
  devices-file call still stands). On macOS a pseudo-terminal refuses the speed ioctl, so the
  host opens it without one; writes aren't drained (`flush` is `tcdrain` and deadlocked the
  test). `latch-cli/tests/live_serial.rs` plays a board on a pty pair. Both live tests read
  `latch run`'s lines through a channel with a deadline, so a stalled run fails, not hangs.
- **Not yet:** midi-file-player and midi-file-recorder need assets (a `.mid` from the asset
  store, a recording saved into it); the native side has no asset contract, and N4's images,
  audio and video need the same one, so it should be designed once, there or before.
- **MIDI In and MIDI Out:** 148 nodes at that commit.
  `midi.ts` ported whole: parse and encode, bend conversions, the page's access, listeners and
  senders choosing ports by name.
  - MIDI is part of `Net` (defaulted off), not a separate devices trait: it reuses the network's
    recording. Each listener and sender subscribes to the host's MIDI events and plays them at
    its node's frame start, as midi.ts's handlers had run between frames. A port is
    `(id, serial)`, so a replugged device is a new port, as in the browser.
- **Replay:** the fake network now stands in for Web MIDI (stories plug and unplug ports, play
  messages, refuse access; it logs access requests, sends with their `at`, and how each request
  ended). Stories in both nodes' `node.vectors.ts`. **214 MIDI In and 3,728 MIDI Out frames, all
  exact.**
- **Live:** `live_midi.rs` on `midir` 0.11. Access opens the system's MIDI at the next frame;
  ports are rescanned every 500 ms; every input is opened (sysex ignored, as Web MIDI without
  sysex); sends go through one thread holding the outputs, so a note's end `at` waits there.
  `Net::frame` (new) gives it the frame clock. `latch-cli/tests/live_midi.rs` opens two virtual
  ports and checks a note heard and a note played and released after its Length; it skips where
  the system has no MIDI. CI installs `libasound2-dev` for the build.
- **Harness:** the grid's table check got a 60 s timeout too (it imports every ported node).
  CI failed `a24c9a7b` on MIDI In's own `node.test.ts`: CI records every test file, and the device
  nodes' unit tests mock Web MIDI / Web Serial outside the scripted network, so their frames carry
  no traffic to replay. They call `skipFile()` now. **Check a new device node by recording the
  whole unit suite for it** (`LATCH_VECTORS_NODES=<id> npm run test:unit`), not just the stories.
- **Next:** CONDUYT on serial (twelve nodes, his `conduyt` crate, recorded at the transport), then
  BLE; the asset contract for the MIDI file nodes (and N4).

## 2026-12-11 (night): Function and Expression run natively in QuickJS (branch `rust-rework`)

- **What runs:** `function` and `expression` in a new crate, `latch-code` (rquickjs 0.15,
  quickjs-ng; not for wasm32). 146 nodes ported.
  - Each node gets its own QuickJS runtime, which runs the TypeScript executor's body nearly
    verbatim (`glue.js`): the same `with (ctx)`, preamble, state and output spreading. Rust does
    the trust flag, `code.trim` on non-text (V8's message) and the marshalling, as the recorder
    writes values (plain data as data; anything else opaque under its constructor's name).
  - `Math`'s transcendental functions are `latch_value::math` (same bits on every platform);
    `Math.random`, `Date.now` and `performance.now` read the frame's source and clock, lent to
    QuickJS by `host.rs`, a scoped thread-local pointer: the native code's only `unsafe`.
  - **Limits the browser lacks:** 64 MiB heap per node, 1 s per frame. A runaway loop puts
    "Stopped: …" on the error output and the node runs again next frame; its own try/catch can't
    hold it.
- **Replay:** `Ported::messages` names outputs holding an engine's error message; the node and
  flow replays compare them for being a message, not for the text (QuickJS's wording differs).
  Scenarios in each node's `node.vectors.ts` (number formatting, strings, sort, JSON, regex, key
  order, state across frames, recompiles, errors). **1,076 Function and 1,479 Expression frames,
  all exact** (no ulp needed even for `Math`).
- **Known differences, documented in the crate:** no `Intl`, `structuredClone`, `TextEncoder`;
  `localeCompare` compares code units; `toLocaleString` doesn't group; `Date#toString` has no
  zone name; `new Date()` reads the system clock. Locale waits on the ICU question.
- **Harness:** the grid's per-node timeout is 60 s (Function's file imports its editor
  component). With `LATCH_VECTORS_NODES` naming no network node, `net.test.ts` has no tests and
  vitest calls the file failed; harmless.
- **Codec cases (from the mutants):** estimate edges above the floor, the 65,535-byte frame and one
  byte more, partial ANNOUNCE/SUBSCRIBE fields, two more MessagePack headers, and a Rust test for
  bytes as a map's `__proto__` (the replay's bytes stand-in can't show it). 159 encodes, 127
  decodes, none differ.
- **Next:** devices, scoped in `plans/N3_DEVICES_2026-12.md`: MIDI first (a fake exists, ports by
  name, a live loopback over virtual ports), then serial, CONDUYT (his `conduyt` crate), BLE.

## 2026-12-11 (evening): CLASP natively (branch `rust-rework`)

- **What runs:** the eight CLASP signal nodes (Connection, Subscribe, Set, Emit, Get, Stream,
  Bundle, Gesture), in `latch-net/src/clasp/`. Video send/receive wait for N4. 144 nodes ported.
  - `codec.rs`: `@clasp-to/core` 4.3.2's encoder and decoder, byte for byte, quirks included: the
    buffer sized from its estimate (strings counted in UTF-16 units but written as UTF-8, a
    bundle sized as if empty), BigInt timestamps with V8's errors, and the decoder's bounds.
    `codec.vectors.ts` records 151 encodes and 122 decodes into `_adapters/clasp-codec.json`. All
    replay; the only exceptions are 2 legacy MessagePack frames, which aren't ported (no 4.x relay
    sends them).
  - `client.rs`: the JS `Clasp` class as the nodes use it. It covers the handshake, the parameter
    cache, subscriptions in `Map` order, `get`, `time()` and PONG. Callbacks come back as notes
    in the order the library calls them; a callback that throws ends that message's handling.
  - `mod.rs`: the pool from `connections.ts`. It holds connections by id, reconnects with
    backoff, keeps per-node state and does gc. Timers fire at the start of the first CLASP node's
    frame, then socket events are handled; a connect the browser awaits in-frame blocks here, up
    to ten seconds.
- **Host:** `socket_open` takes a subprotocol ("clasp"); `socket_wait` blocks for events;
  `clock_between_frames` returns Date.now readings taken between frames; `Connection::config`
  returns the panel's settings. The live host reads CLASP connections from the connections file.
- **Recording:** stories in each node's `node.vectors.ts` use `tests/helpers/claspStory.ts`:
  - real frames from the JS encoder;
  - `when` plans that answer a socket when it is made;
  - the fake now reports a throwing handler as a browser would, without passing the error on.
  - Recording fixes:
    - the console is muted while a node runs, because vitest stamps every line with Date.now()
      and that was recorded as a reading by the node;
    - the CLASP module is imported up front, because its evaluation drew random numbers into
      the first case;
    - the grid gets an empty connections store;
    - the wiring test, which mocks the executors, opts out (`skipFile()`).
  - Not recorded:
    - CLASP Connection has no grid (every case would wait out a ten-second connect);
    - gallery flows with a node that dials a server itself (`DIALS` in `flows.test.ts`): the
      loopback flow had reached the public relay from the test run.
  - **Result:** 5,177 CLASP frames, none differ.
- **Live:** `latch-cli/tests/live_clasp.rs` runs `clasp-router` 4.5 in the test process (it and
  tokio are dev-only). The binary dials it once from a Connection node and once from the
  connections file, then sets, subscribes and gets.
- **Findings in CLASP itself (not changed):**
  - JS `matchPattern` builds a regex without escaping, so `.` matches anything, and a `(` throws
    and drops the rest of the message.
  - A long non-ASCII string can overflow the encoder's buffer estimate ("Offset is outside the
    bounds of the DataView").
  - The Rust `clasp-client` 4.5 drops a gesture's phase and gestureId.
  - Under vitest fake timers a connect timeout says "Connection timeout" (the executor's own
    timer); in a browser the client's "Connection timeout after 10000ms" wins. The port follows
    the browser, and no story records a timeout.
- **Mutants (codec):** first run 291 caught, 32 missed. The estimate edges all sat under the
  4,096-byte floor; no frame hit the 65,535-byte limit; decode cases set every optional
  ANNOUNCE/SUBSCRIBE field at once. Fixed with more cases (see the next entry); the rerun on the
  missed functions leaves 2, both without an observable effect.

## 2026-12-11 (small hours, later still): TLS natively (branch `rust-rework`)

- **What runs:** MQTT over `mqtts` and `wss` (all four of the app's transports now), `wss://`
  WebSocket connections, `https://` fetches. OSC always dials `ws://`, as the TypeScript does.
- **One trust rule for all of them** (`live.rs`):
  - `native_roots` are the system's certificates, read by `rustls-native-certs`. It honours
    `SSL_CERT_FILE` and `SSL_CERT_DIR`, so a private CA works without a new flag.
  - `tls()` builds one rustls client config with the provider named outright (`aws-lc-rs`, already
    in the build through rumqttc), so rustls can't panic over more than one provider.
  - `fetch_tls` gives ureq the same roots; it brought Mozilla's own before.
- **Crates:** no new runtime crate. These features were turned on: rumqttc
  `use-rustls-no-provider`, tungstenite `rustls-tls-native-roots`, rustls and
  rustls-native-certs directly. Dev-only: `rcgen` 0.13 (aws-lc).
- **Tests:** `latch-cli/tests/common/tls.rs` makes a CA at test time (no key in the repo) and a
  TLS-terminating proxy in front of the plain in-process servers. The binary gets
  `SSL_CERT_FILE` pointed at the test CA.
  - New live cases: `mqtts` and MQTT over `wss` (by IP), `wss://localhost` (by name), and
    `https://localhost`.
  - Each fails as it should when broken: without the CA, `UnknownIssuer` (MQTT, WebSocket);
    without `fetch_tls`, "Failed to fetch".
  - All four live-test files passed five runs in a row.
  - cargo-mutants on the TLS code (`native_roots`, `fetch_tls`, `tls`, `open_ws`, MQTT
    `options`): 9 caught, 3 unviable, 1 missed. The miss was older code: a username never
    reaching the broker. A unit test now checks the login goes in, and fails on that mutant.
- **CI fix:** c1782f88's Native Replay failed. PR #35's `osc/node.test.ts` drove OSC with its own
  fake socket, and CI records every `runFrames` of a ported node, traffic it couldn't see
  included. On this branch that test now uses the shared fake network, so its cases record with
  their traffic and replay (OSC: 3 files, 1,476 frames, none differ). The fake gained `history()`
  and `openedSocket(n)` for tests' own checks. Lesson: re-record everything (`LATCH_VECTORS_NODES=<id>
  npx vitest run`, not just net/grid) after merging main-side tests of a ported node.
- **Next:** CLASP, then QuickJS and devices.

---

## 2026-12-11 (small hours, later): fixes for main (PRs #35, #36), followed on the rework

He asked for the fixes found while porting to go to `main`. Each is its own branch from `main` and
its own PR (not merged: his call), merged into `rust-rework` as #34 was. Worktree:
`latch-worktrees/fix`.
- **PR #35 `fix-osc-messages`:** OSC no longer hangs the tab. The decoder's scans are bounded,
  and what it can't read is dropped. No type tags means no arguments, and text frames are
  skipped. Every standard type is read (`b d h t c r m S N I`, `[ ]`), so arguments after a blob
  aren't misread. Its DataView has a length. Bundles are unpacked, eight deep at most. A `null`
  on Send isn't sent every frame. Integers past int32 go as floats.
  - Tests: 12 cases in `osc/node.test.ts`, each failing on the old code (the decoding cases hang
    it).
  - Checked live: Chrome on a dev server at :5181, against a local `ws` bridge sending every bad
    frame, then a bundle and a message. The tab kept 60 fps, and Every delivered `/a`, `/b`,
    `/fader` in order.
- **PR #36 `fix-saved-wires`:** the wire drop's cause, traced. Vue Flow runs the canvas's
  `isValidConnection` on every edge it's given (`createGraphEdges`, `EDGE_INVALID`), and
  `v-model:edges` writes the drop back. Now an edge already in the flow (it has an id; a drag
  doesn't) passes. A second commit lets number, string and boolean connect to data, with the LLM
  reference regenerated.
  - Checked live: the drop reproduced on `main`'s code, and with the fix the wire stayed, drew,
    and survived a reload.
- **Receive** (plan §7): only a frame late; `changed` does fire, through `receiveLastSeen`. Not
  changed on `main`. My earlier summary to him wrongly said it never fires.
- **Rust:** `osc.rs` follows #35: the codec line for line (`decode`, `decode_packet`, an `Open`
  stack for arrays) and the null rule. A new story sends every formerly-hanging frame, every
  type, and bundles (nested, too deep, cut short). 1,457 OSC frames, none differ.
  cargo-mutants on `osc.rs`: 138 caught, 5 unviable, 5 timeouts (they make closing arrays loop
  for ever, so the tests hang: caught), 1 missed: a stray `]` with no `[` open. A unit test and a
  story case now cover it, and fail on that mutant.
- **Next:** TLS (`mqtts`, `wss`). `aws-lc-rs` is already the crypto provider in the live build,
  through rumqttc's WebSocket support, so TLS adds no heavy crate.

---

## 2026-12-11 (small hours): OSC runs natively; the live host stops piling up (branch `rust-rework`)

- **CI** for d0337efa: everything green, mac-arm64 included.
- **Node-owned sockets** in `latch_core::net` (`socket_open/events/send/close`, `SocketEvent`): OSC
  dials its own `ws://host:port` rather than a connection. `latch-net/src/osc.rs` is the node with
  the OSC codec from `connectivity/shared.ts`, line for line (int32 wrap, float32, BOM-stripping
  TextDecoder, unknown tags skipped without reading data).
- **Recording:** the fake network has a `WebSocket` class (Chrome's error for a URL that doesn't
  parse); the grid installs it too, so OSC's default dial is recorded instead of reaching
  Node's real WebSocket. Fixed on the way: `net.test.ts` unstubbed `fetch` after its first node,
  so nodes after it would have met the real one. 6 OSC stories (dial throttle, open/error/close,
  send-on-change, host and port changes, bad URLs, Connect off and on, decoding, Every): 1,433
  frames with the grid's, none differ. `net_stop.rs` checks its dispose.
- **Live:** `live_osc.rs` runs the binary against an OSC-over-WebSocket bridge in the test process
  (ticks arrive decoded; the node's value is echoed back); fails with sends broken. Text frames
  are skipped (the node reads binary).
- **TypeScript findings, for him** (plan §7): `decodeOSCMessage` hangs the tab on a message with no
  NUL after the address, no type tags (old-style OSC), a string cut short, an empty one, or any
  text frame; OSC resends a `null` every frame. Not fixed here (main's code); the native decoder
  drops what would hang and skips text frames.
- **Audit:** the live host kept an entry for every fetch, request, publish and OSC socket for the
  whole run (a slow leak over weeks; a publish to a broker that's down never even settles). Now a
  ticket table forgets each once it's done (`Tickets` in `live.rs`, with tests). Stale docs fixed:
  the CLI's header and skip message, `latch-net`'s feature comment, the fake network's header.
- **Checked:** 136 nodes, 72,905 frames, none differ; 21 flows; TS suite 570 files, 5,860 tests;
  cargo-mutants on `osc.rs`: 71 caught, 4 unviable, none missed; the four live tests (MQTT, HTTP,
  WebSocket, OSC) passed every repeat.
- **Next:** TLS (`mqtts`, `wss`: many hosted brokers need it), then CLASP, then QuickJS and devices;
  then N4 graphics.

---

## 2026-12-11 (late night): HTTP connections and WebSocket run natively (branch `rust-rework`)

- **HTTP connections:** `latch-net/src/http_conn.rs` is `HttpAdapter` (`request`,
  `executeTemplate`) as functions: base URL joining, the connection's headers only to its own
  origin, `{{placeholders}}` (inherited `Object.prototype` members included), template bodies,
  Content-Type, and every early error with the adapter's message. Recorded from the real adapter
  on a scripted `fetch` (`tests/unit/vectors/adapters.test.ts`; cases in `HttpAdapter.vectors.ts`
  beside it) into `_adapters/http.json`; `latch-nodes`' `tests/adapters.rs` replays it: 71 cases,
  none differ. Breaking the origin check fails 46 of them and the live test.
- **WebSocket:** `latch-net/src/websocket.rs` from `executors/websocket.ts` (a `Socket` handle in
  `latch_core::net`: listen, send), 6 stories (lookups, dial throttle, messages and the pulse,
  Every and overflow, sends on the rising edge only, changing and dropped connections): 599
  frames, none differ. `tests/net_stop.rs` checks its dispose.
- **Live:** the connections file takes `http` and `websocket` connections as the app exports them.
  HTTP dials with the adapter's HEAD check and is connected however it ends (a press before that
  is refused "Not connected", as in the app). WebSocket (`tungstenite`, `ws://` only; binary
  frames skipped, they're a `Blob` in the browser) reconnects as `scheduleReconnect` does.
  `live_http.rs` (now with a connection: base URL, auth, a template) and `live_websocket.rs` run
  the binary against servers in the test process; each fails when its send is broken.
- **Checked:** 135 nodes, 71,472 frames: 71,463 exact, 9 within tolerance, none differ; TS suite
  re-recorded (570 files, 5,858 tests). cargo-mutants on `http_conn.rs` found 10 gaps (single
  braces in placeholders, `AbortSignal.timeout`'s range, a config with no templates); each now has
  a test or a recorded case. A second run over `http_conn.rs` and `websocket.rs`: 74 caught, 1
  timeout (a mutant that loops for ever), 1 missed (a template ending in `{`; now tested). The range check's message is Chrome's and has no vector (the recorder
  runs in Node, which words it differently).
- **CI:** the run for eef7bfae passed everything; its mac-arm64 Electron build was cancelled
  waiting for a runner, not failed.
- **Open:** TLS (`mqtts`, `wss`; ureq already does `https`), OSC, CLASP; devices; QuickJS.

---

## 2026-12-11 (night): HTTP Request runs natively (branch `rust-rework`)

- **Merged PR #34's fix into the rework** (fire-and-latch `http.ts`), so the port follows the
  behaviour main will ship. PR #34 itself stays unmerged.
- **Host (`latch_core::net`):** `fetch`/`fetched`/`cancel` for direct URLs (the node builds the
  request, the host only carries it) and an `Http` handle (`request`, `execute_template`,
  `answered`) for connections. **`latch-net/src/http.rs`**: line for line from `http.ts`, and
  `dispose` aborts a request in flight.
- **Recording:** the fake gains `fetch` (respond / fail; aborts it logs itself) and HTTP handles
  (answer / refuse); `net.test.ts` fakes timers and moves them to each frame's time, so timeouts
  land on a known frame. 6 HTTP stories: edges and the in-flight lock, JSON/text/non-2xx,
  failures and bad JSON, timeouts (number and string), what is sent (header order, bodies by
  method), the connection modes and their errors, a non-string URL throwing.
- **Live:** any `--realtime` run gets the live host (direct URLs need no connections file);
  ureq, one thread per request, 4xx/5xx as responses. `tests/live_http.rs` runs the binary
  against an in-process server (JSON, a 404 page, a POST echo, a timeout); checked by breaking
  the method and the timeout.
- **Checked:** 134 nodes, 70,873 frames: 70,864 exact, 9 within tolerance, none differ; full TS
  suite re-recorded (569 files, 5,855 tests). cargo-mutants on `http.rs`: 40 caught, 2 timeouts
  (mutants that loop for ever), 5 unviable, 1 missed: `dispose`, against a tree copied before
  its test existed (`net_stop.rs` now fails when `dispose` does nothing).
- **bellows:** he says it now has a full C++ wasm build. Read its latest before N6 (audio); the
  FFI notes in plan §1.6 predate it.
- **Housekeeping:** the CLI tests leaked a temp file or folder on every failed run (about 60
  had piled up); they clean up on drop now. Old spike builds and review copies cleared from
  the scratchpad, and `native/target` cleaned (it had grown to 4.4 GB).
- **Open:** HTTP connections natively (templates, base URL, auth: `HttpAdapter`), then
  WebSocket, OSC, CLASP.

---

## 2026-12-11 (evening): N3 starts: MQTT runs natively, on a host's connections (branch `rust-rework`)

- **Host side (`latch_core`):** `inbox` is `engine/inbox.ts`; `net` is the connections a host
  gives nodes. A node pulls at the start of its frame (messages its listeners kept, publishes that
  settled, in settle order) where the TypeScript adapter pushes; `ctx.connection()` with the
  shared dial throttle. `Node::dispose` now gets the host, so a node lets go of what it holds.
- **`latch-net`** with `mqtt`, line for line from `engine/executors/mqtt.ts`.
- **Recording traffic:** a node's `node.vectors.ts` can tell network stories (`net`);
  `tests/unit/vectors/net.test.ts` plays them on a fake connections store
  (`tests/helpers/fakeNet.ts`) that logs both what happened before each frame and what the node
  did. The replay plays the first into a recorded host and checks the second. 8 MQTT stories:
  lookups, dial throttle, Latest/Every and overflow, wildcards, topic and connection changes,
  publishes and refusals, going offline.
- **`latch-nodes`** (new): every native node gathered for a host (`latch-cli` uses it); the
  replay and registry tests moved here from `latch-nodes-pure`.
- **Undid `node_files!`** (from this morning): cargo-mutants and rustfmt both find files by
  walking `mod` declarations and can't see into a macro, so every node file had dropped out of
  mutation testing and `cargo fmt --check`. Categories are plain `pub mod` lines plus a `NODES`
  list again; the registry test catches a module left off the list. The ~120 node files
  rustfmt hadn't seen since are reformatted (import order only).
- **Checked:** 133 nodes, 67,743 frames, none differ; 21 flows (gallery mqtt-listener replays,
  though with no broker it only waits for its connection). cargo-mutants on `mqtt.rs` and `net.rs`:
  48 caught; the misses were an unused function (removed), a default no host used (now
  required), two equivalent mutants, and `dispose`, which no vector exercised (now
  `tests/net_stop.rs`, checked by breaking it). `eslint .` ignores `native/target` (rustdoc output).
- **Local mutants:** set `RUSTDOC=$(rustup which rustdoc)` as well as `RUSTC`, or the baseline's
  doctests fail (Homebrew rustdoc, rustup rlibs).
- **Live MQTT (`latch_net::live`, feature `live`):** `latch run --connections <file>` takes the
  app's connection configs (`MqttConnectionConfig`, its defaults) and runs in real time
  (`--frames 0`: until stopped). rumqttc over TCP or WebSocket; one thread per connection files
  messages, settlements and status for the node to take next frame. `tests/live_mqtt.rs` runs the
  binary against rumqttd in the test process over both transports (breaking payload parsing
  fails it; five runs clean).
- **Browser ↔ binary, by hand:** the app (worktree dev server, Chrome) and `latch run` on one local
  broker (`--example broker`), each publishing to the other over WebSocket; the binary's
  connections file was the app's `exportConnections()` output as is. Found on the way: the editor
  drops a Number→Data wire after import that both engines run (plan §7).
- **Next:** HTTP after PR #34.

---

## 2026-12-11: nodes register where they're written; HTTP stops blocking; what testing the whole thing takes

- **Registration (rust-rework, 7b6ce90f):** each Rust node file ends in its own `NODES` entry, as
  a `node.ts` ends in `defineNode`; categories gather their files with `latch_core::node_files!`;
  `Ported`, `Parity` and `BusEnd` live in `latch_core::registry`. A test refuses an executor not in
  its file's entry, a file its category doesn't list, a category the crate doesn't list, and a
  duplicate id (each broken on purpose and caught).
- **HTTP (app fix, branch `fix-http-no-block` from main, PR #34, not merged):** the request runs in
  the background as gltf-loader's loads do; Loading shows; Stop or deleting the node aborts it and
  drops a late result. Built-in `defineNode({ deferred })` now reaches the engine (it only did for
  custom nodes). Worktree `latch-worktrees/http` (its `node_modules` is an APFS clone of def's: a
  symlink makes Vite refuse files outside the root).
- **Measured:** 3 of the 107 shipped flows run natively; graphics and audio block the rest
  (`main-output` 49, 3D 24, `audio-output` 22, `webcam` 19). The core builds for wasm32. Plan
  §5.1 sets out running the editor on the core first (TypeScript executors bridged for unported
  nodes) as the quickest way to test the whole app on Rust; his call (§8.7).
- **Toolchain:** Homebrew's `cargo`/`rustc` come before rustup's on `PATH` here, so
  `rust-toolchain.toml` was never applied locally (both are 1.95.0, so nothing differed). Use
  `RUSTC=$(rustup which rustc) ~/.cargo/bin/cargo` for wasm32.

---

## 2026-12-11: a maintainability review, and the engine split (branch `rust-rework`)

A third independent review, for structure rather than bugs: ten findings, eight acted on. The
full list, with commits, is the last section of `docs/agents/AUDIT_2026-12-10_rust-rework.md`
(now frozen; open items live in `RUST_REWORK_PLAN_2026-12.md` §7).

- **Engine:** `graph.rs` is the flow as it runs, built without side effects; each node's
  `NodeState` moves whole across an edit; engine-wide state is never rebuilt. Contexts come from
  one `Env` the engine and the replay both fill.
- **Bugs:** a top-level id equal to an expanded one (`i1/mul` beside instance `i1`) misrouted
  wires and panicked on the first edit; now refused at load. Object Set on `__lookupSetter__.0`
  built an array, not `{"0": 5}`; fixed, with a recorded case the old code fails.
- **Rules in one place:** SameValueZero and `Object.prototype`'s members in `latch-value`,
  `isHigh` in `latch_core::trigger`, each node's parity rule on its `NODES` entry,
  `clippy.toml` refusing platform math.
- **Harness:** script steps recorded in the `testScript` shape and parsed strictly; record shapes
  typed in `tests/helpers/vectorFormat.ts`; each node's grid scenarios in `node.vectors.ts`
  beside its `node.ts` (re-recorded byte-identical); `runNode` takes `perfNow`.
- **Replay:** 66,561 frames over 132 nodes, 66,552 exact and 9 within tolerance; 20 flows; TS
  suite 5,841 tests.

**Next:** N3: `engine/inbox.ts` in `latch-core`, a pull-model host interface for connections with
recorded traffic, MQTT first. **His calls:** HTTP blocking vs the deferred path (deferred
recommended); the event clock; ICU4X; JS parser libraries; which bellows N6 links; archiving old
HANDOFF entries.

## 2026-12-10 (late night): a review of the rework, its fixes, and a live engine

On `rust-rework` (draft PR #33). He asked for a whole review of the direction, the organisation
and the code, then to carry on. The review is in `AUDIT_2026-12-10_rust-rework.md`: an
independent reviewer read `native/` against the TypeScript, `cargo-mutants` ran over the core,
and I went over direction and layout.

**Verdict:** the direction holds, and the core matched the TypeScript where it was read line by
line. The weak spot was the harness, where three rules could let a real difference pass.

**Fixed** (`ecc16ab3`, `c7371103`, `cf302036`, `f19676f2`):
- **Comparison:**
  - one node with an ulp allowance used to loosen its whole flow, strings included; now it
    loosens only what its wires reach;
  - text that only looks numeric must match exactly, and a zero keeps its sign.
- **Missing vectors** fail the replay (`LATCH_VECTORS_SKIP=1` skips). Before, they passed, which
  made cargo-mutants' first runs meaningless.
- **Restart:** a `testScript` step can Stop and Play, which showed native `stop()` dropping badges
  the runtime store keeps.
- **Loading:** saved controls are read as plain JSON, not the vectors' tagged form, and any
  numeric `formatVersion` loads.
- **Lookups:** an id index ends quadratic lookups (8,000 nodes: 20.7 s to 3.6 s).
- **`Send`:** `Node`, `Clock` and `RandomSource` are `Send`.
- **Shared values:** arrays and objects are `Arc`-shared, so a wire no longer deep-copies and
  `===` identity is back. A 10,000-item array through 200 Monitors took ~220 ms a frame; 60 frames
  now take 0.18 s.
- **Grid:**
  - every pair of inputs is crossed (66,151 frames, all matching);
  - error messages are compared (dispatch's one inexact message fixed);
  - skips are capped at 50‰ a node;
  - the hand-written tables' ids are checked against the definitions.

**Live engine** (`3e75d384`): `Engine::update_graph` is `updateGraph`.
- Everything kept per node id survives an edit for the ids still there: state (same type only),
  overrides, trigger edges, badges and outputs.
- Removed ids are disposed. An id added back shows its old outputs until it runs, as
  `nodeOutputs` keeps them.
- A `testScript` `graph` step edits the running flow; `live-edits.latch` covers it.
- Of 9 breaks, 8 fail the replay. The ninth can't be seen: a running node resets its badge in
  the frame it runs.
- New engine unit tests cover what no flow reaches: multiple inputs, portless wires, empty soft
  errors, saved versions, and a host's clock.

**Mutation testing:**
- **Setup:** `native/README.md` says how. Point `LATCH_VECTORS` at the vectors and pass
  `--test-workspace=true`; otherwise every mutant "survives".
- **First valid run** over `engine.rs`/`expand.rs`: 133 caught, 0 missed, 55 timed out at 20 s.
- **Rerun with a 150 s limit:** 16 missed.
- **Run over the live engine** (`engine.rs`, `expand.rs`, `errors.rs`): 225 mutants, 192 caught,
  20 missed, 12 unviable, 1 timed out.
- Every survivor of both now fails a unit test (`326754f8`, `e76ed7f4`, `cbcd7c22`), except six
  that no test can tell from the correct code:
  - the 0.25 s delta clamp at exactly 0.25;
  - instance outputs carried across an edit, which the next fold rewrites;
  - `expand`'s two flat-graph shortcuts;
  - the ids of expanded wires, which nothing reads.

**Also done:**
- **Registry** (`aa8c36da`): crates add node types to `latch_core::registry::Registry`, with
  closures that can carry host services. `LATCH_WRITE_PORTED=1` writes `ported.json`.
- **Load errors** (`e76ed7f4`): typed as `flow::LoadError`.
- **Ports** (`0242a21f`): a wire's port definition is found once.
- **Layout** (`ebbdde30`): one Rust file per TypeScript source file, now the README's rule. The
  shared executor files (`input.ts`, `debug.ts`, `signal.ts`) keep one Rust file each; the
  subflow nodes and `spring` were the only exceptions and are split.
- **Registry check** (`e70075ff`): a test fails for any `impl Node` missing from `REGISTRY`. This
  does what generating the table would, with no build script. Ulp allowances stay in the
  registry, as the planner (N5) needs to know which nodes aren't bit-exact.
- **CI:** the skip cap failed on `cf302036` (subflow: 1 dirty case of 8). Up to two skips are now
  allowed outright (`c4e05fef`).
  - Lesson: re-record the whole suite before pushing harness changes; the grid alone
    missed it.

**State at `e70075ff`** (CI green): 130 nodes. The grid replays 66,161 frames: 66,152 exact,
9 within ulps, 0 differ. The 13 flows replay 54,676 node outputs: 54,638 exact, 38 within
tolerance (downstream of an `lfo`, `random` or other node with an allowance), 0 differ; every error badge matches.

**Open** (ranked in the audit):
- the rest of a live engine: presses, frame hooks and `connectedOutputs`, which come with
  their nodes;
- per-frame map allocation, the main cost now (~3.3 µs per node per frame);
- per-node vector stories beside each `node.ts` (`grid.test.ts`'s hand tables are 534 lines);
- the default clock panics on `wasm32-unknown-unknown` (N7): the host must supply one, and
  this Mac has no wasm target to test it;
- slimming the docs: the plan's status log, and HANDOFF before 2026-12, which would move to
  `archive/` if he agrees.

**Second pass, later that night** (`e3fb0e81`, `78dfac12`, `ef718409`; details in the audit's
last two sections):
- **Audit:** nothing unpushed or lost (the local-only branches are squash/rebase leftovers);
  the plan's stale figures corrected; `CLAUDE.md` points at `native/`.
- **Shared state** (`latch_core::shared`), with `defineLifecycle`'s hooks, and Send and Receive
  on it (132 nodes). This is N3's groundwork.
- **Second independent review:** six confirmed differences, all fixed:
  - identity in Json Parse, Join, Batch and To Array;
  - outputs lost when an instance turned into a node;
  - state lost on a type change and back;
  - overrides for absent ids;
  - files with lone surrogates;
  - Object Set's array copy.
  Each now has a flow (`identity`, `edit-*`) that fails on the old behaviour. The recorder's graph
  step now keeps unchanged references, as the editor does.
- **Found in the TypeScript:**
  - HTTP Request blocks the whole flow while it waits (the `deferred` path was never turned
    on). How native HTTP should behave is his call before N3 ports network nodes.
  - Receive sees a change a frame late, always: its change flag is dead.

**His calls:**
- HTTP: block as now, or turn on `deferred` in the browser first;
- the event clock and control tree;
- ICU4X;
- the JS parser libraries;
- which bellows (C or C++) N6 links, now that he is bringing the C version to parity.

---

## 2026-12-10 (night): subflows, overrides, and the first gallery flows run natively (130 nodes)

On `rust-rework` (draft PR #33). Nothing touches bellows or bellowsjs; he's doing bellows' C parity.

- **Expansion:** `native/crates/latch-core/src/expand.rs` ports `engine/expandGraph.ts` line for
  line, with the same node and wire order, ids, budget, depth checks, messages and private keys.
  `Engine::with_subflows(flow, subflows, make)` expands before sorting (`Engine::new` runs none).
  The engine folds each visible instance's outputs and its first inner error after every frame
  (`foldSubflowInstances`), and a Replicator gets only the error.
- **Files:** `Flow::from_file` reads multi-flow files (`exportedFlows`, `activeFlowId`). Port
  records are normalized as `normalizeV2Doc` does them. `latch check`/`run` take such files.
- **Nodes:** subflow, subflow-input (`subflow_default`), subflow-output, replicator and
  copy-index in `latch-nodes-pure/src/subflows/`. 126 ported.
- **Error badges:** native `last_error` used to keep only thrown errors. It now follows the
  runtime store's `lastError`: thrown, else soft (`error`, then `_error`), else the loop message.
  The flow recorder now:
  - records every node's badge;
  - records the nodes subflows expand into (only the Subflow and Replicator ones past 1,000);
  - loads files through `migrateToExport`, as the app does.

  The replay compares the badges too.
- **Flows:**
  - `subflows.latch`: instances, Replicators, nesting, self-containment, missing subflows;
  - `subflow-ports.latch`: typed Defaults, own values, wires beating them, split lists,
    repeated or malformed port records;
  - `subflow-budget.latch`: nested Replicators running out;
  - `subflow-budget-edge.latch` and `subflow-budget-copies.latch`, which put the 5,000-node
    budget exactly on its boundary.

  25 deliberate breaks, all caught after two rounds. The first round missed every budget
  off-by-one, because no flow sat on the boundary.
- **Debounce and throttle:** both read `ctx.totalTime`, not the clock as the plan said, so they
  were ready once stories could set time per frame. Stories put the 125 ms boundaries exactly on
  frames (dt 1/16 s). 15 breaks: 11 caught. Of the other four, three can't be told apart from
  the original (a negative delay or interval acts as 0; a throttle's pending value is always its
  last input). The fourth, plain `!=` in place of `sameValue`, was caught once the story held a
  repeated NaN.
- **Overrides:** the engine now has runtime overrides, the layer MIDI bindings, scene morphs and
  recorded motion write to (`engine/overrides.ts`). Each run lays them over the controls, skipping
  blank numbers; an unset one does set, unlike a saved value. The readers rank them above a wired
  input. A file's `testScript` sets and clears them by frame (`native/flows/overrides.latch`).
  6 deliberate breaks, all caught after moving clear-one onto a node whose fallback differs.
- **Special outputs** (`_controlUpdates` etc.) write back to the document. Only shader, bellows,
  eeg-classify and mouth-calibrate emit them, so they wait for those nodes.
- **First gallery flows:** porting `monitor` and `oscilloscope` makes lfo-scope, ramp-laps and
  value-threshold all-native. Gallery snippets now record for 600 frames, the N1 exit test's
  length, and all three match. The oscilloscope's audio input needs the audio engine and errors
  natively.
- **Not done, and why:**
  - **Migrations:** no ported node is past data version 1.
  - **Event clock:** there's nothing in TS to match; it's a server-runtime design and his call.
  - **Schedule:** needs time zones, `croner` and `suncalc`.
- **Numbers:** 39,971 grid frames over 130 nodes, 39,962 bit-exact, 9 within ulps. Twelve flows
  match, outputs and badges.
- **Still open in N1:** event-clock and async nodes, migrations.
  Also open: the ICU decision (array-sort, format-number) and schedule's time zones.

## 2026-12-10 (evening): N2 begins: math, logic, string and most of data run natively (121 nodes)

All on `rust-rework` (draft PR #33). He's working on bellows' C parity separately, so nothing here
touches bellows or bellowsjs.

- **58 more nodes** (`554f095b`, `fd8f78a3`): all of math but `random`, all of logic but `chance`
  and `catch-errors`, all of string. Each mirrors the TypeScript line by line, raw control reads
  and throws included.
- **JavaScript in Rust** (`native/crates/latch-value`): comparisons and `==`, `JSON.parse` with
  V8's key order, `toFixed`, UTF-16 string operations, regular expressions on the `regress` crate.
  Each is checked against tables recorded from V8; none differ. The README lists the modules and
  the known differences.
- **Recorder fixes:** a `__proto__` key set the copy's prototype instead of being written, and a
  lone surrogate made a vector file unreadable. It's now written as U+FFFD, which is what the
  native side and any UTF-8 exit of a browser hold.
- **Grid:** wider text/data values and a per-node table of control combinations (`EXTRA` in
  `grid.test.ts`).
- **Random numbers:** `random` and `chance` too. The recorder keeps each frame's `Math.random()`
  draws and the replay hands them back through `ctx.random()`. A flow's draws are kept in run
  order, so `native/flows/dice.latch` checks the engine's order. Live runs use a seeded generator
  (`latch run --seed`, 0 by default). An injected double draw failed both replays.
- **Error events in the engine** (N1): every node's error after it runs (thrown, soft or on a
  loop), under its label, only changes as events. `catch-errors` reads them. Native defs now
  carry each node's name, for labels.
- **Code:** counter, template, toggle, value-delay (the plain four; function and expression
  run user code and wait).
- **Inputs and time:** constant, slider, knob, textbox, trigger, xy-pad, keyboard, time. Clock
  readings are now recorded per frame and replayed like random draws, so a node that reads
  `Date.now()` (trigger's timestamp) is checked rather than skipped.
- **Timing:** start, interval, delay, timer, metronome, step-sequencer, euclidean, tap-tempo,
  ramp, timeline, cue-list, repeat. Stories can now set their own frame step, time, frame
  number and `performance.now()`; ten
  deliberate breaks (one per node, two for metronome) were each caught, after six stories
  were sharpened because their first version missed.
- **Data, 31 of 42** (`6bdafefe`, `8c90427f` and the sequence commit): arrays, objects (path
  get/set with JavaScript's corners), conversions, JSON, router, to-array, batch/join/split.
  The grid's new `SEQUENCES` stories check stateful nodes; each was proven by breaking the port
  on purpose and seeing replay fail. `JSON.parse` fails with V8's exact messages
  (json-parse outputs them), and `parseInt` rounds as V8 does per radix.
- **Finding:** V8's own `parseInt` gives different answers above 2^53 on arm64 and x86-64,
  because one C++ line compiles to a fused multiply-add on arm64 only. The native side follows
  its CPU. CI confirmed the x86-64 branch.
- **Replay:** 121 nodes, 38,500 frames: 38,491 bit-exact, 9 within tolerance, none differ.
  `JSON.parse`'s 78 error messages match Node 22 locally and Node 24 in CI. CI was
  green on every job for each batch.

**Next:** N1's subflows,
event-clock and async nodes, overrides and migrations. Waiting on a decision: ICU (ICU4X) for
`array-sort` and `format-number`. No gallery snippet runs fully native yet. The
nearest need output nodes (`monitor`, `main-output`; `trigger` is native now), so the N1 exit test needs a
decision on what those mean headless.

---

## 2026-12-10 (later): N1 started: whole flows run natively; `latch run`

All on `rust-rework` (draft PR #33).

- **CI was red** on the N0 push. The defs drift check failed because wavetable's default is a table of `Math.sin` values,
  and CI's Node 24 computes `sin` one bit differently from Node 22. The check now keeps the committed
  number when the fresh one is within 1e-12 (`eb19a638`).
- **Graph core** (`native/crates/latch-core/src/{flow,engine}.rs`): reads a v2 document and runs it
  frame by frame the way `ExecutionEngine` does: order, wires, coercion, defaults and blank
  controls, delta clamp, errors keeping outputs, loops. `RUST_REWORK_PLAN_2026-12.md` (N1 so far)
  lists the rules.
- **Flow parity:** `tests/unit/vectors/flows.test.ts` records `native/flows/*.latch` through the
  real engine on a mocked clock, and the Rust replay compares every node every frame. Both flows
  match (one exactly, the other within 1e-12 where `sin`'s last bit spreads).
- **`latch` binary** (`native/crates/latch-cli`): `latch check <flow>` and `latch run <flow>`,
  which prints JSON lines on a simulated clock.
- **Math from the `libm` crate:** `f64::sin` calls the platform libm, so results differed by OS.
  `libm` is the same everywhere. It beat Apple's libm at matching V8 in 21 of 22 functions, and
  glibc in 15 of 22 (glibc ahead in `tanh`, `log10` and `pow`). CI's replay passed on Linux
  against Node 24's vectors. All N0 frames are
  now bit-exact against Node 22.

**Next:** the rest of N1 (subflows, event-clock and async nodes, overrides, migrations), and N2 a
class at a time, moving each class's executor tests onto `runNode` so they record.

---

## 2026-12-10: everything before Rust is live; the rework starts on `rust-rework` (N0 built)

He asked for all prior work to be committed and live before the rewrite, and for the rewrite to
happen on its own branch.

**Audit (all checked, not assumed):**
- **The app is live:** latch.design serves 1.20.1 (its `version` chunk). `main` equals tag
  v1.20.1, the GitHub release has all 9 assets, and CI on `main` is green.
- **Branches:** every local and remote branch's commits are in `main`, through a squash-merged PR
  or an identical commit subject. The two exceptions hold nothing that isn't shipped:
  - `spike-g1` has the G1 prototype, superseded by the shipped GPU Particles / Points 3D;
  - `hotfix-1.7.2` has a version bump that was never released (its fix is in `main`).
- **No stashes.** The main checkout is clean, but parked on the old `release-1.12` branch
  (1.10-era code; all of it is in `main`). Its dev server shows old code until it moves to `main`.
  Left alone: it's his checkout.
- **Lost:** the 2026-12-08 five-node Rust spike lived only in a scratchpad and is gone. N0 rebuilt
  it properly. The 2026-12-09 spike sources match their copies in `docs/agents/spikes/`.
- **Stale tag:** the local tag `v0.2.0` points at a different January commit from the remote
  one. Both commits are in `main`. Harmless, left as is.

**Done:**
- PR #32 (the spike docs) squash-merged as `5eb37a58`.
- `rust-rework` branched from that commit and pushed. Draft PR #33 makes CI run on it; it isn't
  for merging.
- **N0, the parity harness** (`RUST_REWORK_PLAN_2026-12.md` §5, `native/README.md`):
  - with `LATCH_VECTORS=<dir>` the unit tests record vectors, and a grid adds awkward values,
    control ranges and uneven-frame sequences;
  - `native/` holds `latch-value`, `latch-core`, `latch-defs`, and `latch-nodes-pure` with the
    five nodes;
  - 1,311 frames replay: all bit-exact except one LFO frame, 1 ulp off through `sin`. 1,532
    conversion checks are exact;
  - `native/defs/nodes.json` comes from `npm run docs:native`, with a drift test;
  - CI: Unit Tests uploads the vectors, and a Native Replay job runs fmt, clippy and the replay.

**Next on the branch:**
- N1: the graph core and `latch run` for pure-node flows, compared with a browser run over 600
  frames.
- With it, N2 a class at a time, moving each class's `tests/unit/executors` tests onto `runNode`
  so they record too.
- Merge `main` into `rust-rework` whenever `main` moves.

---

## 2026-12-09 (late): Rust spikes — shader pixels, bellows FFI, three.c on wgpu-native

He confirmed the YHK D346 prints with 1.20.1. Then the next Rust spike, which needed no download:
every built-in shader stage rendered by the app's `ThreeShaderRenderer` in Chrome and by naga's
WGSL on wgpu 31 (Metal), same uniforms, same input. 40 of 48 bit-identical, 6 within 1/255; the
two others (Watercolor, Film Grain) use the `fract(sin(x)*43758.5)` hash, which ANGLE and naga's
Metal output compute differently. Details in `RUST_REWORK_PLAN_2026-12.md` §1.5; harness in
`docs/agents/spikes/rust-2026-12-09/parity/`.

Then, told to look for himself rather than wait on those two questions:
- **bellows (§1.6):** there is no Rust bellows. The C++ (`bellows-embedded`, behind
  `bellows-wasm`'s C ABI) compiled natively and called from Rust matches the browser's
  `bellows.wasm` bit for bit on all 43 units, given `-ffp-contract=off`, musl libm, and the
  2048-point wavetable header first. The default build is within −82 dB.
- **three.c (§1.7):** built against wgpu-native compiled from source (no Dawn binary). It needed
  two shimmed Dawn calls; 78 of 81 bench scenes render cleanly, and the other three are GL-only
  or empty by design.

Open: pixel diff of three.c vs three.js; then one LATCH shader through naga on the same device,
sampled by three.c. Possible small fix: a sin-free hash in Watercolor and Film Grain.

---

## 2026-12-09 (later): 1.20.1 (printer audit against TACK / Platen)

Audit of 1.20.0's printer work against the two benches in ~/Downloads and, for the MXW01, the
`catprinter` Rust crate (docs.rs, MXW01 only). Fixed:

- **MXW01** is not 51 78: `22 21` control packets on AE01 (0xA9 [rows LE, 0x30, 0x00] → 0xAD
  [0x00]), picture LSB-first on AE03 (`PrintStep.target: 'data'`, adapter resolves `data` char).
  No feed command (blank rows) and no known darkness command (left out rather than guessed; a
  0xA2 intensity is folklore, unconfirmed). Both benches treat MXW as 51 78; if an MXW01 prints
  with that, set Printer = Cat printer.
- **ORGBRO X3**: name X3/ORGBRO → Nordic UART first (TACK `forceTransport:'nus'`: its FF00 is only
  status). Hand-picked protocol → `prefer` service (luck/phomemo → FF00, cat/mxw → AE30); the
  node reconnects when that changes.
- Flip 180° (XOR with YHK's own turn, as TACK's `effRot`); Pace live (`adapter.paceMs`).
- Last-resort transport: any non-generic service with a writable char, as ESC/POS (Platen).
- Chooser prefixes = TACK ∪ Platen. Removed the dead ESC/POS-only encoder in `escpos.ts`.
- `formatSlider` (utils/controlValue): slider decimals follow the step (every slider showed 2).

Reference disagreement kept open: Platen picks the protocol by service (a YHK on AE30 → cat), TACK
has a YHK protocol written for "this YHK" (the maintainer's): Auto follows TACK; Printer = Cat
printer is the way out. Thermal Photo Booth's sibling, **Snap and Print** (4 nodes: Trigger,
Webcam, Snapshot, Thermal Printer), shipped in 1.20.0 too.

Then the Rust deep dive went on with two spikes (scripts in `docs/agents/spikes/rust-2026-12-09/`,
findings in `RUST_REWORK_PLAN_2026-12.md` §1.4–1.5):

- **Census:** all 408 executors run headless in Node over a generated input grid. 155 are pure
  (N2's scope; 32 stateful, 1 async); the grid alone yields 12.5k frames / 33k output values in 5 s.
  It found six executors that threw on an off-type input (AI text nodes, object path helpers, Color
  Ramp, Gamepad Visual, which also mutated its upstream's output), fixed in 1.20.1 with tests;
  three executor tests used fake contexts without `num`/`str` and now use `createExecutionContext`.
- **naga:** all 48 built-in shader stages → Vulkan GLSL 450 (mechanical, ~60 lines: UBO, split
  samplers, `texture(`, bool→int) → WGSL, validated. Found the `'void main'` ⊂ `mainImage` bug
  (`hasOwnMain`, fixed). wgpu (pure Rust) can do the raw pass on a Mac with no binary download.

Still owed: hardware test (YHK D346 first). Rust next spikes (§7): wgpu pixel diff (crates only),
three.c on Mac (Dawn binary needs his yes, or wgpu-native from source), N0 for real, bellows FFI
(his answer on the Rust bellows first).

---

## 2026-12-09: 1.20.0 (every common thermal printer, Thermal Photo Booth, Delay fix)

Branch `post-1.19.0` (from 4e27f241). The maintainer's printer advertises as "YHK D346" and has no
Phomemo or NUS service, so the ESC/POS-only adapter couldn't print. Protocols were ported from
his working benches (TACK `tack (16).html`, sigil-pi's Platen `platen (2).html`, in ~/Downloads):

- `services/ble/escpos/printerProtocols.ts` (pure): `buildJob(protocol, …) → PrintStep[]` for
  escpos (DC2 density over NUS/FFF0), phomemo (`1f 11 02 04`, 255-row blocks), cat (`51 78`
  packets, CRC-8 0x07, LSB rows, energy, lattice), yhk (`1d 49 f0 19`, 180° turn, bare LFs),
  luck (enable/wake/stop with waits); `feedBytes`, `catFlowControl` (0xAE pause),
  `protocolFromName` (YHK → yhk, GB0/GT0/MX0/MXW/YT0… → cat), `PRINTER_SERVICES`, name prefixes.
- Adapter: transport table (cat AE30/AF30, Phomemo FF00, FFF0, 18F0, ISSC, NUS, HM-10), any
  writable characteristic on the matched service as fallback, waits while a cat printer pauses,
  multi-step jobs with per-step waits, `paceMs`. Error names the services it saw.
- Node: Printer (protocol), Darkness, Pace controls (defaults keep old flows; no version bump);
  `_printer` line in the preview names the printer, protocol and transport.
- Profile: chooser lists every printer name prefix + asks for every printer service; recognition
  only by distinctive names/services (bare `MX` dropped: Logitech MX mice).
- Thermal Photo Booth example (`thermal-photo-booth`), engine-tested with uneven frames
  (`tests/unit/data/photo-booth.test.ts`); countdown is Time + Sample & Hold, not Timer + Delay.
- Delay: stops releasing at a pulse when a 0 follows in the same frame (was swallowing triggers
  after slow frames).

Open: **hardware test** on the YHK D346 (if it prints upside down, YHK may not need the 180° turn
on that model; if blank, try Printer = ESC/POS or cat). Not yet seen in a browser with a live
camera: the booth's countdown on screen. Rust planning still pending.

---

## 2026-12-08 (late): 1.19.0 (experience pass, Depth Show, review fixes)

Branch `release-1.19.0` (from `deferred-standalone`). The machine crashed mid-session; the old
worktree under /private/tmp was lost with its uncommitted work, which was redone from the session
record. Worktrees now live in `../latch-worktrees/` (outside temp). Gates: typecheck and eslint
clean, 557 files / 5,644 tests green, `vite build` clean.
- **Experience pass:** palette search order (be3e0399), Endpoint picker and readout wrap/tail
  (af9dff4d), agent framing without zooming in (b4bc72b5), Done buttons on steps without a check
  and Muse snippet steps (37a3e388).
- **Cold review fixes:** EEG model saved via `_controlUpdates` (subflows), class-balanced CV folds,
  `MAX_WINDOWS` 400 so Train stays fast, `EegAligner` resyncs on a counter jump (9ec581b9); step
  checks: existing wires join the baseline, Play counts only in the card's flow; frame() clamped to
  `MIN_ZOOM` and skips a collapsed pane; Agent Says tail 110 (102c8cc8).
- **Depth Show** example (48bf165c, f3b278f4) with Key Input `number`, Counter `multiple` trigger
  inputs and Depth to 3D `scatter` (08dff621). One cloud serves looks 1 and 3 (camera colour vs
  neon, scatter by look). Performance: the first draft (two clouds, GPU Particles, 1280×720, bloom
  threshold 0.1) ran 6–7 fps in a production build; this one runs 27–36 fps on the M1 with the
  editor showing. GPU Particles on top of it cost ~16 ms a frame, so it is not in the example.
  Checked each look in Chrome with a drawn scene and a fake bass (no camera/mic prompts answered).
- **Late asks (cc5f959b, acd515d1):** Thermal Printer and the Phomemo T02: 255-row `GS v 0` bands
  (both T02 drivers), `1f 11 02 04` after `ESC @` on FF02 only, subscribe FF03/FF01, `Mr.in`
  name prefix (mzramna/phomemo-t02-linux matches it). **Needs the maintainer's T02 to confirm.**
  virgilvox/sigil-pi's Platen also speaks the "cat printer" protocol (0x51 0x78 on AE30/AF30,
  GB01/MX/YHK names) and declares more transport services (18F0/2AF1, ISSC, FFE0, FFF0, FEE7):
  LATCH speaks neither yet, a good next step if the T02 turns out to be a cat-family clone. The
  printer no longer reads a still texture back every 100 ms (key: object, `texture.version`,
  text, sizes; video/render-target/canvas stay live). Main Output got a popout button
  (`openOutputWindow` with its node id; it already fed an output surface).
- **Open:** EEG Classify still needs a real Muse; Heightfield has no background cut, so the
  Wireframe look keeps the back wall as a flat sheet; the Rust rework deep dive is next.

---

## 2026-12-08 (evening): the deferred stand-alone items, and the Rust rework plan (local `deferred-standalone`)

Worktree branch `deferred-standalone`, on top of local `post-1.18.0`; nothing pushed. Gates at the
end: typecheck clean, eslint clean, 557 test files / 5,627 tests green, `vite build` clean.
- **DOMPurify override** (`"dompurify": "3.5.1"`) and the **stale ROADMAP rows**.
- **Tutorial checks (66021efc):** snippet steps can carry a check (`play`, `changed: [keys]`,
  `wire`); `SnippetSteps.vue` ticks a step when its check passes. Nine "Start here" snippets have
  checks; a new `muse-brain-states` snippet.
- **EEG Classify, 7.10 (46efa60e):**
  - Muse EEG gains an `eeg` output (an aligned `EegBlock`; `services/eeg/eegBlock.ts`).
  - The new `ai/eeg-classify` node records labelled takes, trains a Riemannian classifier
    (`@hackbuild/biosignal` 0.1.2, wasm), cross-validates, saves the model in node data and
    predicts live.
  - Verified in Chrome with a synthetic stream (100% held-out accuracy, survives a reload).
  - **Needs a real Muse.**
- **Agent node, 7.8 (0ef75886, d6504c04):** `ai/agent` runs `@hackbuild/agent` 0.1.6 toward a
  written goal, on Chrome's built-in model or an AI Endpoint.
  - Its tools (`services/agent/nodeAgentTools.ts`) wrap 12 LATCH agent tools through the same
    registry: look, inspect, read, find, learn, check; add, wire, unwire, set, remove, undo.
  - It works with the tab's agent access off. The registry takes the node's own mode and its
    per-run grants (`transport: 'node'`, `owner`).
  - It counts as a code node for trust (`CODE_NODE_TYPES.agent`, code key `goal`).
  - The consent prompt's "for the rest" answer now covers only the same asker. Before, it
    could answer another agent's queued request.
  - Checked live on :5195 against a local scripted OpenAI-style stand-in: a look, then an add
    that asked first, happened on Allow once, glowed and undid in one step.
  - **The cold review** (one subagent, given only the code) found three issues, all fixed in
    d6504c04:
    - a wired goal now needs a yes, with its text shown, before every run;
    - any agent edit switches an Agent node off;
    - a wired Run waits 10 s after the last run.
  - README count 408.
- **Syphon spike (c32e072b, `plans/SYPHON_SPIKE_2026-12-08.md`):**
  - `node-syphon` 1.6.0 is N-API and universal, so no rebuild is needed for Electron 43, which
    has `sharedTexture`.
  - Its postinstall `curl`s an unpinned "latest" framework zip. Build the framework from
    pinned source instead.
  - First slice: a desktop Syphon Out over IPC pixels.
  - No live test (no unvetted binary was fetched).
- **Rust rework plan (`plans/RUST_REWORK_PLAN_2026-12.md`):** grounded in three checks run
  today.
  - Five pure nodes were ported to Rust against vectors from the TypeScript executors: 1,909
    outputs; all exact except 14 `sin` outputs within 2 ulp. The spike crate is in the session
    scratchpad, not the repo.
  - three.c has no runtime GLSL but takes embedder textures, so shader nodes need a raw pass
    beside it. On a Mac it runs through Dawn, since there's no EGL.
  - The executor contract is small enough to mirror.
  - The plan covers: a crate layout; a vectors-first parity harness (N0); phases N0–N8 with
    exit tests (N0–N3 about 9–12 weeks); risks; and six decisions that are his.

**Open, for him:**
- the plan's §8 decisions (start N0 now? audio route A or B? three.c as a dependency? where is
  the Rust bellows?);
- an EEG check with a real Muse;
- an OK to fetch or build Syphon.framework for a live Syphon test.

---

## 2026-12-08: runtime targets, the deferred work, and a native track (local `post-1.18.0`)

Planning only; no app code changed. On his questions about running flows outside the editor
(Node-RED-style services, APIs, serverless, a generated front end, hardware adapters,
user- and platform-defined targets, server-side canvas), and then about a native version.
- **947f1348 `plans/RUNTIME_TARGETS_2026-12.md`.** Covers:
  - capabilities per node;
  - the engine extracted from Pinia;
  - host services and adapters, including remote devices;
  - YAML target manifests;
  - the planner and a front end generated from the Control Panel;
  - the CLASP control tree;
  - frame and event clocks;
  - server canvas through headless Chrome;
  - security.

  Phases R0–R8. It ends with four decisions for him in §12.
- **947f1348 `plans/DEFERRED_WORK_2026-12.md`:** one plan per deferred item.
  - 8.5, several flows at once, shared-runtime multiplayer, 8.6, the `pure` flags and the npm
    editor fold into the runtime phases.
  - EEG Classify: Muse 2/S today; OpenBCI and LSL possible; uses `@hackbuild/biosignal`.
  - The Agent node, tutorial checks and a Syphon spike stand alone.
- **`plans/RUNTIME_NATIVE_RUST_2026-12.md`:** his "what if three.c, a Rust bellows and Rust for
  the rest" question.
  - Verified facts on three.c: r187 API in C99, native and wasm, pixel parity, no run-time TSL.
  - **No Rust bellows found:** only the C++ core and its wasm build.
  - LATCH's dependency counts: Tone.js 47 files, bellows 36, 2D canvas 51.
  - A layout; costs (a full rewrite is ~9–15 months).
  - The recommended hybrid: Rust as a target, nodes ported one by one with parity tests.
  - Five small spikes.
- **Kickoff for a fresh session to explore it:** `handoff/KICKOFF_RUNTIME_2026-12-08.md`.

**His to answer:**
- the §12 decisions in the targets plan;
- where the Rust bellows is;
- whether moving off Tone.js is on the table;
- whether R1 stays a TypeScript extraction.

**Still open from before:**
- the hardware checks;
- the DOMPurify override (high-severity advisory through monaco; 3.5.1 fixes it) and the stale
  ROADMAP rows, both offered and unanswered.

---

## 2026-12-07, night: 1.18.0 released

- PR #28 squash-merged as **672b994b**, tag **v1.18.0**: 9 release assets, latch.design lists
  406 nodes.
- GitHub Actions had a major outage: CI didn't start until about an hour after the PR opened
  (closing and reopening the PR queued a second run, which cancelled the first). Nothing failed.
- **Left:** the hardware checks (headset, Stream Deck, CONDUYT/BLE); everything else on the
  roadmap is done or decided.

---

## 2026-12-07, evening: the open decisions, made (local `post-1.17.0`)

On "whatever you think is best. make the decisions". Decisions 53–55 in `ROADMAP_2026-12.md` §6.
- **59e336fe Import prompt for files without code** that can reach the camera, devices or the
  network: what they can reach, then Open or Cancel. An import while playing stops first.
- **b3f30b74 + a4988c06 Subflow presets and scenes.** Presets and scenes read every control a node
  has, so a Subflow node's parameters count; its presets are kept per subflow. Which subflow
  it runs is never saved in a preset or scene, since switching it would drop wires. That was
  found by checking in Chrome.
- **bacc011c Subflow agent tools:** list, group, enter, leave, unpack.
- **Left as they are:** DMX In (no hardware), Analog In's `A0`, `isSessionSupported` on load, and no raw
  FFmpeg command node.
- Checked in Chrome on :5191: the presets section on a Subflow node (save, recall), and the reach
  prompt (Cancel imports nothing). No console errors; scratch flows deleted.
- Gates: tsc 0, lint clean, 551 files / 5,566 tests. Every fix mutation-checked.

**Cold review:** 2 medium and 4 low findings, all fixed in fd687035 (`AUDIT_2026-12-07_post-1.17.0.md`).
Then released as 1.18.0.

---

## 2026-12-07, later: the last FFmpeg nodes (local `post-1.17.0`)

On "continue", after listing what's left. Picked as the only self-contained item needing no decision.
- **18d80754 FFmpeg Extract Frames and Frames to Video** (parity 4.8; extract audio is Convert's
  MP3/WAV).
  - `runJob` reads back every output matching a pattern, and takes arguments computed from its
    input files.
  - A list source with the same items doesn't re-run.
  - Real ffmpeg.wasm in Chrome: 12 PNGs → 2 s H.264 at an even size → 6 frames back out.
  - 406 nodes.
- The parity plan's tracking rows (5.x, 7.7) corrected.
- Gates: tsc 0, lint clean, 550 files / 5,558 tests.

**Not built, deliberately:** a raw FFmpeg command node (ffmpeg.wasm can't reach the network or the
disk, so the risk is a hung tab, but the plan never asked for it).

**Still open:**
- **Needs his decision first:** the import reach prompt; subflow presets and agent tools; DMX In.
- **Hardware checks:** as in the entry below.

---

## 2026-12-07: 1.17.0 shipped

On "release". Everything on `post-1.16.0` went out as **1.17.0** rather than 1.16.1, because it
adds a node (XR Input) and a feature (VR and AR).
- PR #27: CI green, including all four Electron builds. Squash-merged as **7610d85a** and tagged
  **v1.17.0**. The Release run passed with 9 assets.
- latch.design serves 404 nodes.
- Gates at the release commit: tsc 0, lint clean, 548 files / 5,547 tests, `vite build` OK.

**Still the maintainer's:** checks on real hardware: a headset (Quest browser, Vision Pro Safari,
AR on a phone) and a Stream Deck. Also whether `isSessionSupported` starts an OpenXR runtime on
Windows, and which board's numbering Analog In's new default should assume. The roadmap has no
open item that can go ahead without one of these.

---

## 2026-12-06, later: post-1.16.0 audited and fixed; a VR example (local `post-1.16.0`)

On the maintainer's "audit, update handoff, then continue". Still on local `post-1.16.0`
(`wt-116`), not pushed.

- **Audit** (`AUDIT_2026-12-06_post-1.16.0.md`): one cold reviewer on `17e32186..5715a55c`.
  No high findings; two medium, both WebXR: Vision Pro's look-and-pinch pointer overwrote the
  hand (Select never fired), and each XR frame ran a full uncapped engine frame before submitting
  (a busy flow dropped headset frames). Seven low, among them a failed first session leaving 3D
  blank until reload (three's pixel ratio null) and the code box rebuilding GPU Particles' kernel
  on every key. **All fixed in d36c7138**, each with a test that fails without it; the finer
  parts were mutation-checked.
- **Knock Them Over (VR)**, an example: your right hand is a ball that knocks a tower off a table.
  Examples gained a "VR headset" requirement.
- **9b3c0137 R6:** Stream Deck presses made while stopped fired on Play; a run's first frame now
  drops them. That was the last open row of the roadmap's §3 that needed no decision or hardware.
  The one left, Analog In's `A0` default, needs a call on which board's numbering a new node
  should assume.
- Housekeeping: CLAUDE.md's node count (404); stale memory notes corrected.
- Gates at 9b3c0137: tsc 0, lint clean, 548 files / 5,547 tests.

**Open for the maintainer:**
- ship 1.16.1 (the panel fix) or 1.17.0 (that and WebXR);
- a headset check (Quest browser, Vision Pro Safari, AR on a phone);
- whether `isSessionSupported` on load starts an OpenXR runtime on Windows (see the audit).

---

## 2026-12-06, after the release: the panel gap and 5.12 WebXR (local `post-1.16.0`)

Continuing after the 1.16.0 release; on local `post-1.16.0` (worktree `wt-116`), not pushed.

- **6afbd1f7 Every setting in the Properties panel.** A node with a `ui` schema shows only its
  rows in the panel (NodeView replaces the control list), so controls no row bound could never be
  set, in 13 nodes: Physics Body's Mass, Friction, Drag, Spin Drag, Upright, Fast, Push X/Y/Z
  (shipped in 1.16.0 that way), Physics World's Gravity X/Z and Floor Y, Schedule's latitude and
  longitude, the recorders' file names, Note Pattern, Live2D's size, SFZ, CONDUYT Board's Baud
  Rate and Built-in Pins, GPU Particles (its custom kernel had no editor at all: `code` is now a
  widget type), Corner Pin's corners. Panel-only rows for each; a guard test
  (`tests/unit/registry/ui-panel-guard.test.ts`) fails when a `ui` node leaves a control off the
  panel. Checked in Chrome. **A 1.16.1 candidate**, waiting on his word.
- **ff5fa517 5.12 WebXR** (`plans/WEBXR_5.12_2026-12-06.md`, "As built"): Enter VR / Enter AR on
  Render 3D, a VR / AR status output, the XR Input node, `engine.drive()`. Three corrections to
  the plan, all from reading the code (the XR loop drives the engine; XR enabled only around its
  draw; no trigger inputs, since a session needs the click). 11 tests on a fake `navigator.xr`,
  mutation-checked; verified in Chrome with IWER emulating a Quest 3 (stereo draw, controllers,
  hands and pinch, leaving three ways, no console errors). 404 nodes.
- Full suite at ff5fa517: 548 files, 5,532 tests; tsc 0; lint clean.

**Open for the maintainer:** ship 1.16.1 (the panel fix alone) or 1.17.0 (that and WebXR); a
headset check of VR (Quest browser, or Safari on Vision Pro) and AR (a phone or passthrough).

---

## 2026-12-06, late night: 1.16.0 shipped

On "ship, then continue". 1.16.0 = everything since 1.15.0 (physics, character memory, Character
Chat's budget, Live2D arms in front, Motion gestures, Audio Analyzer Bands, the audit fixes).

- Cold review of the unreviewed work (`AUDIT_2026-12-06_1.16.0.md`): two proven Medium findings in
  Physics Body (a failing collider leaked a body per frame; a body whose object changed size never
  fell) and four Low; all fixed in 8f0d6033 with tests, mutation-checked. Physics Body now refits
  its collider on the same body (a new collider: Rapier 0.21's `setShape` doesn't change what it
  collides as) and carries contacts over.
- PR #26: CI green (all four Electron builds first time), squash-merged as **17e32186**, tagged
  **v1.16.0**. Deploy preview checked in Chrome: 403 nodes, Drop and Bounce runs clean.
- Full suite at 8f0d6033: 546 files, 5,516 tests; tsc 0; lint clean.

**Next:** 5.12 WebXR (`plans/WEBXR_5.12_2026-12-06.md`), on local `post-1.16.0`. Two things the
plan missed, found reading the code: a Quest stops the page's rAF while immersive but the page
isn't hidden, so FrameDriver's keep-awake (hidden pages only) won't run the engine: the XR loop
has to drive frames itself. And three swaps the XR camera into every render while `xr.enabled`, and
refuses `setSize` while presenting, so `xr.enabled` goes on only inside the XR draw and Render 3D
holds its last texture while presenting.

---

## 2026-12-06, night: post-1.15.0 audited and fixed; Character Chat's budget; 5.11 Physics (local `post-1.15.0`)

On "audit then continue working on remaining work and plan stuff". All on local `post-1.15.0`
(worktree `wt-116`), not pushed; each fix has a test that fails without it, mutation-checked.

- **Audit** (`AUDIT_2026-12-06_post-1.15.0.md`): one cold reviewer on 318740e9..94567375, six
  findings, all fixed:
  - **07f3b599** (High + Medium + Low): character memories now keep to the page's storage scope
    (`latch:` or `latch-play-<hash>:`), so a flow played from a link can't reach your library's
    memories by reusing its ids; the player prunes them with its database. One open copy per
    memory per page, shared by every node (two subflow instances overwrote each other's ids), and
    a Web Lock keeps it to one tab ("Remember is paused" in the other). The embedder stops when
    MiniLM is unloaded (it was loading it); recall waits at most 4 s.
  - **cb2fe113**: Audio Analyzer presets saved before Bands recalled Musical. Bands' default is
    Wide again and new nodes start Musical through `initialData` (decision 48).
  - **64b65206**: a waiting Thermal Printer print no longer prints on a newly chosen printer.
  - **7476c21c**: MediaPipe says it needs WebAssembly SIMD before the 15 MB download (decision 49).
- **4531479c Character Chat's input budget** (last entry's Next): on this GPU the card and Max
  Tokens are counted against the model's context (4,096; TinyLlama 2,048, checked against WebLLM's
  installed config by a test); a refusal halves what was sent, then tries your last message
  alone, then says the card is too long. Chrome's and llama-server's wordings count as too long.
- **c5270c6b 5.11 Physics** (`plans/PHYSICS_5.11_2026-12-06.md`): Physics World and Physics Body
  on Rapier 0.21 (`@dimforge/rapier3d-compat`, inlined wasm, lazy chunk 4.3 MB / 1.7 MB gzipped,
  licence picked up). New `physics` port type, World → Body. 25 tests run real Rapier in Node.
  Checked in Chrome on the Drop and Bounce example: lands, rests, Stop and Play start it over, no
  console errors. Things found while building, now in the node: a ball rolls for ever on a flat
  floor (Spin Drag, default 0.05); Rapier stops a fast ball at fixed walls without CCD but not at a
  thin moving body (Fast); a new mass applies after the next step; an animated model's moving
  parts must not rebuild its body.
- Full suite at c5270c6b: 546 files, 5,509 tests; tsc 0; lint clean.

**Open for the maintainer:** ship 1.15.1 (the arms fix alone) or 1.16.0 (everything above, after a
cold review of c5270c6b)? Real-camera check of the Live2D arms. 1.16.0 is what I'd do.
**Next:** 5.12 WebXR, planned in `plans/WEBXR_5.12_2026-12-06.md`: XR draws from its own
synchronous loop (the engine's frames are async), Enter VR/AR on Render 3D, an XR Input node,
verified with IWER in Chrome; a headset check is his.

## 2026-12-06, later: 1.15.0 shipped; MediaPipe 1.3, character memory, gestures, Live2D arms (local `post-1.15.0`)

On "publish, then continue. make those other decisions for me", then his "live2d arms are super
long now and still wrong".

- **1.15.0 shipped**: PR #25 squash-merged (318740e9), tag `v1.15.0`, the GitHub release with all
  nine desktop assets, latch.design checked. The mac-arm64 build failed once at codesign ("code has
  no resources but signature indicates they must be present") on the runner image the passing runs
  used; `gh run rerun --failed` passed. Re-run before suspecting the build.
- **On local `post-1.15.0`** (worktree `wt-116`, from origin/main 318740e9; not pushed), each with
  tests that fail without it, mutation-checked:
  - 1ffb6c66, 3bebf039, 2a6a34a8, d5fe3f53: the three decisions of the entry below (hashes there
    corrected; they were rebased onto main after the merge).
  - **22bb3f31 MediaPipe 1.3** for the vision tasks (15 MB runtime, was 11). The Audio Classifier
    stays on 1.1.1: from 1.2 the audio runtime carries speech recognition and synthesis (about
    three times the download) that it doesn't use.
  - **fbe226a6 Characters remember** (`services/ai/characterMemory.ts` on `@hackbuild/memory`
    0.1.4, inline wasm): Character Chat's Remember (off by default), Forget, Recalled. One
    IndexedDB database per flow + node + card (`latch:<flow>:<node>:<card>`); Reset keeps it,
    Forget deletes it, deleting the flow deletes its databases (`usePersistence`). Recall by meaning
    only while all-MiniLM-L6-v2 is already loaded (never downloaded from here), else by words; up
    to three notes ride under the message as sent (`turn.sent`), history shows what was typed;
    2000 kept, least recently used dropped. Every operation on a memory runs in turn, so a close
    or Forget never lands mid-write (a test caught a dropped write at Stop).
  - **ee9dd60b Gestures over the idle**: Motion's Gesture + Play Gesture play a clip once over the
    playing one, blending in and back out over Crossfade (at most a third of the clip); Speech
    Actions' gesture outputs wire there. `findMotion` never falls back to the first clip.
  - **1a238b34 Live2D arms** (his report). Cause: since cc807a35 an upper arm pointing mostly at
    the camera read as raised (its angle from hanging), so elbows forward at a desk drove Natori's
    shoulders to +30 and flung both arms straight out: the "super long" arms. Now it reads as
    swung in front (-30, forearm folded in); pointing away, it hangs. A hand above the shoulder
    (0.25 upper-arm lengths; down again below the shoulder) shows the raised drawing he has: on
    his right B, a hand up by his head; on his left D, a hand held out, palm up (he has no raised
    left hand; C is a hand across the waist, E a hand to the chin). Joints keep following under
    it. Drawing switches aren't eased any more: Cubism's pose shows the first part of a group
    above 0.001 and fades between them itself, so an eased switch kept the old drawing up.
    Checked in Chrome with synthetic World Landmarks (hanging, desk elbows forward and down,
    either or both hands up, arms out level, hands on hips). **A camera check is his.**
- Gates on 1a238b34: tsc 0, lint clean, registry and characters tests green; docs regenerated.

**Next:** Character Chat's input budget. Every WebLLM model it offers has a 4,096-token context,
but the system prompt (the card) isn't counted in the 8,000-character history budget, and
Chrome's built-in model's quota is only knowable from a session (`inputQuota` /
`measureInputUsage`); the too-long regex may not match "initial prompts are too large". Plan:
budget the whole request (system + history + max tokens) against the engine's context, with a
clear error when the card alone doesn't fit. Then the roadmap: 5.11 Physics (Rapier), 5.12 WebXR.

## 2026-12-06: 1.15.0 prepared and cold-reviewed on `release-1.15.0`

On the maintainer's "publish, then continue. make those other decisions for me". `release-1.15.0`
is `post-1.14.0` plus 6021ac14 "Prepare 1.15.0" (version, changelog title) and the review's fixes.

- **Cold review** (one reviewer, the code from 598a3eb9 only): no high-severity bugs; four findings,
  all real, each fixed with a test that fails without it (mutation-checked):
  1. **aab01bce Group 3D showed nothing of a Gaussian Splat or Depth to 3D** (medium). Group 3D
     copies each input once, when the object changes; the splat's group is empty until Spark loads
     it and Depth to 3D swaps geometry, so the copies stayed empty or stale. Worse than reported: a
     Spark `SplatMesh` has no `clone` of its own, so any copy is an empty mesh. Both nodes now mark
     their group live (`registry/3d/liveObjects.ts`, a WeakSet) and Group 3D holds a live object
     itself; anything else is still copied. Checked in Chrome: Splat Galaxy through Group 3D draws
     all 31,060 splats.
  2. **5b067e17 Depth to 3D rebuilt every frame with a moving Size**: Size only scales, but was in
     the rebuild key. Now scaled each frame; the relief by the Print Width it was made at.
  3. **b99d9230 Gaussian Splat**: an empty wired URL hid the typed one; now `wiredOrTyped`.
  4. **59b57311 Thermal Printer**: a button press whose picture composed to nothing (a texture
     that can't be read back) stayed waiting and composed every frame past the 10/s limit; spent.
- Gates on the release head: tsc 0, lint clean, 543 files / 5,427 tests, `vite build` passes.

The three decisions left in the late-night entry are taken on local `post-1.15.0` (worktree
`wt-116`, from `release-1.15.0`), for the next release, each with mutation-checked tests:
- 1ffb6c66 **Workstation**: New Seed writes the next seed into Seed (rain → rain+1, the same songs as
  before), so the flow keeps it through Stop and reloads; a wired seed still steps at runtime.
- 3bebf039 **Thermal Printer**: a wired Print pressed while connecting or printing waits, like the
  button; one waits at a time, the latest press's picture (a double press prints once).
- 2a6a34a8 **Audio Analyzer**: a Bands control, version 2: Musical (Bass under 250 Hz, Mid to 4 kHz,
  High to 16 kHz, by the sample rate) for new nodes; `migrate` gives saved nodes Wide, the old split
  (Bass to ~2.4 kHz). The four examples that read the bands were tuned by ear to Wide (Sound City's
  "bass" is its marimba) and keep it; moving them to Musical wants a listen.

## 2026-12-05, late night: W6 under-half nodes all done, Shader preset edits, Natori's arms measured (local `post-1.14.0`)

On "continue", and mid-way his "make sure at some point that arm tracking and mapping of motion is
correct for live2d".

- **Under-half nodes tested** (the 15 from the coverage run, lowest first): **95b80652** Wavetable
  (bug: the PeriodicWave got the DFT's imaginary part, the negative of the sine coefficient, so a
  drawn wave played negated and backwards); **ae50ef30** Serial (bugs: each read was decoded on its
  own, so a UTF-8 character split across reads became two U+FFFD, now one streaming decoder; a
  failed write wasn't recorded, so it retried every frame with Error empty); **154a70f0** LUT FX and
  **81fd846a** Tracking Overlay (no bugs). **34afaaa1** Shader (bugs, below). Then **dacb8878**
  Mouth Voice and **b83741a4** Audio Analyzer (no bugs; Analyzer's Bass is the first tenth of a
  linear 256-bin FFT, 0 to ~2.4 kHz: a maintainer call, since changing it retunes every flow).
  **All 15 done: the coverage rerun shows none under half and none that never ran** (543 files,
  5423 tests green under coverage). Between 50 and 60%, next if wanted: BLE Scanner 0.51, Collide
  3D, Audio Output, SFZ, Compare 0.55, Output Window 0.60.
- **Bugs found and fixed in the rest, each with a test that fails without it, mutation-checked:**
  - **6f1ff366 Beatbox**: an empty wired Pattern hid the typed Custom one (Play did nothing).
  - **5fc6732e Audio Classifier**: a model that failed to load, or a classify that threw, went only
    to the console; a source it couldn't listen to was retried every frame. Now `_error`, and a
    failed source waits for another one (or Stop/Play).
  - **73d711ab Granular**: the decoded-file cache let go of the oldest past six whether in use or
    not; seven nodes on seven files re-fetched and re-decoded every frame, for good. Now only files
    no node wants are dropped, a load dropped mid-flight isn't put back, a failed load retries on
    Play, an empty wired URL leaves the typed one.
  - **56d67e87 bellows kernel boot**: a failed boot cleared `bootPromise`, and every bellows node
    asks each frame, so it booted again every frame (Instrument held its own failure; Workstation,
    Granular, SoundFont, SFZ and FX didn't). `getBellows` now keeps `bootFailure` for its
    generation: one answer until Stop/Play bumps it. A stale boot landing late can't replace it.
  - **0a54fa9d Workstation**: the boot error was read but never output (a silent node); empty wired
    Seed/Style played "latch" in lofi; an unknown style name fell to lofi, now the chosen one.
  - **851e8b45 `wiredOrTyped`** (`@/engine/wiredOrTyped`, its own module: `engine/context.ts`
    reaches the stores via `connection.ts`, so a value import would close the registry cycle that
    `node-import-hygiene.test.ts` guards). The empty-wired-value class: where an input and a control
    share an id, `ctx.str` takes a wired `''` over the control. Fixed for settings in Store's Name
    (wrote to the shared "my-value"), Avatar's Expression, LLM → JSON's System, Audio to MIDI's and
    Split Stems' URL; Granular and Workstation use it. `ctx.str` unchanged (an empty wired string
    meaning "say nothing" is right for text). 54 nodes share a string input and control id; only
    these read them as settings with a `||` fallback. Contributing guide updated.
  - **54ef72f8 Thermal Printer**: the print sent the source composed up to 100 ms before, so with
    Snapshot and Print on one button it printed the photo before, and nothing on the first press.
    A print now composes that frame (the preview keeps 10/s). A wired number threw in composing.
  - **0c339141 Instances 3D**: `dispose3DNode` never called `InstancedMesh.dispose()`, which is what
    frees its instanceMatrix/instanceColor GPU buffers: up to 380 KB leaked per Stop or delete.
  - **c8be90c1 BLE Characteristic**: notifications are on by default; a characteristic that can't
    notify was tried every 2 s for good (a console warning each). Skipped now by its properties; a
    failing subscribe shows on Error; Properties follow the chosen characteristic.
  - **6a63de60 Muse EEG**: an old connect error came back after a later drop; cleared on connect.
- **34afaaa1 Shader**: which preset was loaded into Code lived in runtime state (`lastPreset`), which
  Stop clears, so every Play reloaded the preset over the user's edits. Now `_presetLoaded` in the
  node's data (written through `_controlUpdates`), version 2 with `migrate`: a saved node whose code
  is its own (not the starting code, not another preset's untouched code) is marked loaded. Also: a
  uniform added to a preset's code got no value (the preset's list was used, not the code's; now
  the code's, with the preset's definitions for the ones it declares); failing code was compiled
  every frame (now once per change, `st.failed`); each code change kept its material until Stop
  (now the previous one is freed). `lastPreset`/`cachedUniforms` deleted from `visual/shared.ts`.
- **e6228754 Natori's arms, measured joint by joint** (worktree dev server, Params into Live2D,
  idle/breath/blink off, rendered to an overlay; no camera). Shoulder `ParamArmA*01` runs -30..30:
  30 draws the arm 45° out from hanging (linear, ~1.35°/unit), -30 a ~15° swing in front. Elbow
  `ParamArmA*02` runs -40..10 (Cubism clamps; 20 and 40 draw as 10): -40 folds the forearm ~130°
  in (hand to chest; -20 ~56°), 10 bends it ~25° out. Both sides alike. The old mapping sent every
  bend as the inward fold (a wave drew his hand on his belly), scaled the shoulder as if 30 were
  horizontal (45° showed as 26°), and wrapped an arm overhead-and-in to "across the body".
  Now `ArmJoint { id, outward: Reach, inward: Reach }` with the measured angles; `armPose` returns
  signed degrees (positive away from the body); the elbow's side comes from the 2D cross product,
  its size from the 3D angle; where the picture can't tell (upper arm within ~60° of the camera
  axis, a forearm turning under 15° sideways), the arm reads as raised and the forearm as folded
  in. MediaPipe's source confirms World Landmarks share the image's axes (x right, y down):
  `world_landmark_projection_calculator.cc` applies the same rotation as the image landmarks'.
  Checked in Chrome with synthetic World Landmarks, mirrored and not: wave, hand on hip, hand to
  chest, overhead, forearm toward the camera. **A real camera is still his to try.**
- **3414c53a** CHANGELOG: Shader, Serial, Wavetable; the Natori arms bullet extended. Each later
  fix added its own 1.15.0 line.
- **Not changed, for him:** Workstation's New Seed count is runtime state, so Stop/Play (or a reload)
  returns to the typed seed and loses a song found with it; writing it into the Seed control would
  fix that but changes what the control shows. Thermal Printer drops a wired Print pressed while
  connecting or mid-print (the preview's button waits); left as once-per-press.
- Gates at each commit: tsc 0, lint clean, the touched suites green (docs regenerated where info
  or version changed); the full suite at the end. One slip, caught by the full run: 851e8b45 first
  imported `wiredOrTyped` from `ExecutionEngine`; amended before anything else built on it.

## 2026-12-05, night: W6 decisions, 31 untested nodes tested, 3 bugs fixed (local `post-1.14.0`)

On "continue. make the decisions". Supersedes the late entry's two W6 questions.

- **Decided: the six vacuous test files.** Each real module they imitated got a real test first
  (Image Loader, AssetStorage, the assets store, AudioBufferService, all mutation-checked); the
  three files with nothing left to cover (`executors/visual`, `executors/image-loader-assets`,
  `executors/3d-depth`: Render 3D's own test covers depth) are deleted (2057aed6).
- **The real untested-node list** came from coverage (load had dropped to ~23):
  `CI=true npx vitest run --coverage --coverage.reportOnFailure --coverage.reporter=json
  --coverage.include='src/renderer/registry/**/node.ts' --coverage.reportsDirectory=<dir>
  --testTimeout=30000`, then a node counts as untested when none of its functions ran (v8 names
  them `(anonymous_N)`). **39**, not the 111 a path search suggested. Now tested (fcdda809,
  5af9c7e7, 4cee5747, 6009b2db, and with the fixes below): Not, Or, Abs, Subtract, Cylinder,
  Sphere, Plane, Torus, Transform 3D, Color, Texture Display, Transform 2D, Image Loader,
  Oscillator, Parametric EQ, SVF Filter, Pitch Detect, Beat Detect, Envelope Visual, SoundFont,
  Audio Input, Blob Track, and the ten CLASP nodes' wiring. **Left: the six MediaPipe nodes and
  BLE, BLE Device, Neosensory Buzz.** Also 15 nodes run under half their code (Instances 3D,
  MediaPipe Audio, Audio Analyzer, Beatbox, Granular, Mouth Voice, Workstation, Wavetable, BLE
  Characteristic, Muse EEG, Serial, Thermal Printer, LUT, Shader, Tracking Overlay).
- **Bugs the new tests found, fixed with them:**
  - **6fbad48e Pitch Detect** took the strongest autocorrelation lag, so multiples of the period
    won: 220/440 Hz read 55 Hz, 880 read 440. Now McLeod's NSDF, first peak within 90% of the
    strongest, parabolic refinement (every semitone C2–B6 within 5 cents; a sawtooth on its
    fundamental). Confidence was correlation/rms (= loudness); now the normalised peak. In silence
    it decayed 5%/frame, walking the note down a semitone a frame; now holds 0.15 s then none.
    The Whistle Lift example uses it: **check it with a real whistle** (his; mic).
  - **b199f981 Beat Detect**: energy squared (dB + 100), so readings under -100 dB (a fade) were
    loud and fired beats, and silence's -Infinity made the threshold Infinity: deaf until Stop.
    Also a pause stayed in the tempo average; a gap over 2 s now restarts it. Check with music.
  - **45fa7d4d** The Asset Browser never showed the store's error (a failed upload vanished), and
    in a batch a later success cleared an earlier failure; now an alert lists them. The upload
    dialog's `accept` had no splat types (5.10's files could only be dropped). Desktop delete sent
    the whole Windows path as the file name (worked only while the path stayed in the folder).
- CHANGELOG 1.15.0 has the three (6aadae1b). Gates at the end: typecheck 0, `lint:check` clean,
  full suite 527 files, 5,244 tests passed (11 todo) at 6aadae1b.
- Lessons: `git rm` stages at once, so the next `git commit` takes the deletions with it (I had to
  redo two local commits). A gate chain like `tsc | grep; lint && commit` doesn't stop on type
  errors: count them and test the count. `describe.each` names join with " > " for `-t`.

- **Later the same night: the last nine.** The MediaPipe six (one file,
  `tests/unit/registry/mediapipe-nodes.test.ts`), BLE, BLE Device and Neosensory Buzz are tested.
  Fixed with them: the MediaPipe nodes held a departed hand/face/body/objects/mask and gave it back
  when turned off or the video dropped (36ff7d02, `clearCached` in `ai/shared.ts`); Gesture's
  Gesture/Confidence ignored Min Confidence (now None under it); BLE sent a byte slice's whole
  buffer, skipped 0, couldn't send numbers and retried a failing write every frame (7e427993;
  decided: a number is one byte, a list of numbers a byte each, true/false 1/0, new tip); Buzz kept
  a stale error after connecting (34072fb2). Coverage rerun: **0 nodes never run**, 531 files /
  5,298 tests passed. 15 still run under half their code (same list as above).
- **TypeScript 7 can't be used with vue-tsc yet:** 7.0.2's package exports only a version stub and
  `unstable/*` (no JS language service), which vue-tsc 3.4 runs on. W6 takes TS 6.0.x (newest 6.0.3;
  typescript-eslint allows `<6.1.0`) with vue-tsc 3.4. TS 6 defaults `types` to `[]`, so the
  @types we rely on implicitly (web-bluetooth, w3c-web-hid, webxr: transitive today) must be listed.

- **Dirty mode deleted** (f61ec8bc, decision 33): the dirty loop, its tracking, the pure allow-list,
  `pure` on 29 specs and `defineNode`, three dirty-only test files; `graphIndex` lost
  `sourcesByTarget`/`feedbackTargets` (only the dirty loop read them). Custom-node files declaring
  `pure` still load (ignored; tested). Golden flow snapshots unchanged. CHANGELOG notes it.
- **TypeScript 6.0.3 + vue-tsc 3.4** (26302ad8): `types: ["web-bluetooth"]` with
  `@types/web-bluetooth` as a real dependency; OSC encoders typed `Uint8Array<ArrayBuffer>`;
  the rename field and Perform pane/canvas refs moved to `useTemplateRef` in their composables
  (vue-tsc 3 doesn't count `ref="x"` as using a destructured binding; mutation-checked through
  label-editing and ControlPanel-behaviour tests). **package-lock changed: `npm ci` after
  checkout**; don't run it in the main checkout while his dev server runs.
- Gates at 26302ad8: typecheck (both configs + tsconfig.node) 0, lint clean, 528 files /
  5,279 tests passed, `vite build` OK.

Next: the 15 under-half nodes; after that W6 is done and the branch (1.15.0) needs his word and a
cold review before shipping. Pitch Detect, Beat Detect, BLE and Buzz changes want a real check
(mic/music, a BLE device, a Buzz).

---

## 2026-12-05, late: 5.10 Gaussian Splat; kickoff refreshed (local `post-1.14.0`)

On the maintainer's "update handoff and continue working".

- **52cd8961** `handoff/NEXT_SESSION_KICKOFF.md` rewritten for today (it still described 1.10.0 as live).
- **932b39f9** **Gaussian Splat** (`registry/3d/splat-3d/`, `@sparkjsdev/spark` 2.4.0, MIT, World Labs):
  - `services/visual/splats.ts` is the only module touching Spark (a lazy 2.8 MB chunk, 980 KB
    gzipped: its wasm and workers are inlined). Spark needs one `SparkRenderer` inside each scene,
    made with the WebGLRenderer that draws it. A loaded splat's group carries an empty mesh
    (`spark-hook`, `frustumCulled = false`) whose `onBeforeRender` gives the scene it is drawn in
    one, shared by every splat there; Scene 3D, Group 3D, Render 3D (effects included) know
    nothing of splats. The first frame draws nothing, the next the splats. The node's dispose
    calls `releaseSparkRenderers()`, which frees the ones in scenes with no splat left
    (`userData.latchSplat`).
  - The node outputs one group for its life; Flip Upright (default on: most scans are y-down) and
    Scale go on the splats inside, so Transform 3D, which mutates its input, can move the group.
    Tint is applied as display values (`setStyle(hex, LinearSRGBColorSpace)`). Library files and
    samples are fetched in the page and passed with their names (`.splat` has no header, blob
    URLs no extension); URLs are fetched by Spark with progress. Old splats stay up while a new
    source loads and are cleared if it fails.
  - Sample **Galaxy** (`public/samples/galaxy.spz`, 264 KB, 31,060 splats, MIT): made by
    `scripts/make-splat-sample.mjs` with Spark's own SPZ encoder, seeded (same bytes each run).
    Spark's demo splats state no licence, so the example doesn't hotlink them. New sample kind
    `splat`.
  - Example **Splat Galaxy** (tilted, turning, bloom). Node count 401; 510 files / 5,267 tests.
  - Tests: the adapter's scene bookkeeping and loading against a stand-in Spark
    (`tests/unit/services/visual/splats.test.ts`), the node's loads, races, failures and Stop.
    Mutation-checked (one equivalent survivor: `sr.parent !== scene` vs `!sr.parent`).
  - Chrome, production build: the sample renders (68 fps); two splats in one scene share one
    SparkRenderer and sort together; bloom, tint, opacity work; a node deleted while running and
    a real Stop leave the scene clean, and Play rebuilds; a bad URL shows Spark's error on the
    badge; the example opens from the gallery. **Not checked**: the desktop app (its CSP allows
    blob workers and wasm, read, not run), a real phone scan, a large (millions) scan's memory.
  - Lesson: `runtime` store `stop()` only flips the UI state; the engine's `stop()` (the Stop
    button) is what disposes node state. Use the button in browser checks.

- **e1919fa3** W6: the 46 lint warnings cleared (all in tests: unused imports and locals, `as any`
  replaced by a typed helper or a narrow cast); `lint:check`, which CI runs, is now
  `eslint . --max-warnings 0` (a probe file with one warning fails it).
- W6 measured, not done:
  - **Vacuous tests, a decision for the maintainer:** six files import nothing from the app and
    test copies of logic written inside them (e.g. JavaScript's `??`): `executors/visual`,
    `executors/image-loader-assets`, `executors/3d-depth`, `services/assets/AssetStorage`,
    `services/audio/AudioBufferService`, `stores/assets`. 167 of the 5,267 tests. Replace them
    with tests of the real code, or delete them; not done without his word. (The config, styles
    and registry tests that read source files are fine.)
  - **Untested nodes:** 280 of 403 node folders have no `node.test.ts`; 111 nodes are imported by
    no test at all (16 visual, 13 audio, 12 logic, 10 math, 9 AI, 8 OpenCV, 8 inputs, 7 CLASP…).
    That is an over-count: older `tests/unit/executors/*` tests import shared executors that some
    registry nodes wrap (`is-empty`, `pass-if`, `coalesce` via `engine/executors/utility`). For
    the real list, on a quiet machine: `CI=true npx vitest run --coverage
    --coverage.reportOnFailure --coverage.reporter=json-summary
    --coverage.include='src/renderer/registry/**/node.ts'` and read executor function coverage.
    Tried today at load average ~147: three 5 s timeouts under instrumentation (player payload,
    player share, Loudness), which pass in a normal run, so no report.

Open: as below (release on his word; the cold review then). Next: W6's untested nodes (from the
coverage list), then TypeScript 7 + vue-tsc 3, then deleting dirty mode (decision 33).

---

## 2026-12-05: audit after 1.14.0, Natori's arms, 5.9 Depth to 3D (local `post-1.14.0`)

On the maintainer's "ultrathink audit then continue".

- **956ab207** `AUDIT_2026-12-05_1.14.0-release.md`: latch.design and the desktop build checked
  live. Four findings in Face Puppet's arms and framing, all fixed in **cc807a35**: Natori's left
  arm drove arm set C, which only idle motion mtn_02 draws (measured with idle, breath and blink
  off; set A, `ParamArmAL01`/`AL02`, is what he is drawn with); his motions swapped arm drawings
  under the tracked ones (the node now holds the parts it moves visible); arms read Pose's World
  Landmarks, not the image ones, whose aspect squashed angles; Face Puppet frames him to the waist.
  DMX In was never built (decision 35 read it as Art-Net/sACN through the bundled CLASP, set aside).
- **047582cc** **Depth to 3D** (`registry/3d/depth-mesh-3d/`, `@hackbuild/depth-mesh` 0.2.1):
  - `core.ts` loads the wasm by URL through `lazyModule` (Vite emits `depth-mesh-*.wasm`; Electron
    serves it through the app protocol). `build.ts` holds the arithmetic: 0–255 or 0–1 depth to
    0–1, the cloud's camera and scale, per-point and relief UVs, PLY colours.
  - Point Cloud: `dm.cloud` with a pinhole camera, recentred on z, drawn by a small ShaderMaterial
    that samples Color per point on the GPU (manual sRGB decode when the texture isn't tagged
    sRGB). It rebuilds only on a new depth array or a settings change: Depth Estimation wraps the
    same array in a new object every frame.
  - Relief: `photoRelief` with `source: 'depth'` and an opaque picture of the map's size (it only
    reads size and cover); a generation counter drops a build that lands after a newer one or after
    Stop. Scaled into the scene by Size / Print Width.
  - Export (a node action): relief as binary STL, cloud as PLY, coloured from the picture when it
    can be read. The core's outputs are `.slice()` copies, so keeping them for export is safe.
  - Tests run the real wasm (read from `node_modules` in a mocked `./core`); the relief race is
    driven with per-build gates. Mutation-checked: the generation check, the rebuild guard, the
    z recentring, the background cut, relief scale, dispose.
  - Examples **3D Photo Booth** and **Print Your Face**. Node count 400.
  - Checked in Chrome on a production build (`vite preview` on :5212, scratch flows deleted after):
    a synthetic depth dome as a cloud (1,853 points, background cut) and a relief (32,764
    triangles), coloured by Gradient Texture, no console errors; both node faces show the right
    rows per Shape. **Not checked**: a real camera through Depth Estimation, Export's download (not
    pressed), printing the STL.

Open:
- Release on his word: 1.15.0 for all of `post-1.14.0` (CHANGELOG has it so), or 1.14.1 from cc807a35
  alone. The cold review runs at release time.
- Still his: Face Puppet's arms and both depth examples with a real camera; Natori Hears You.
- Next on the roadmap: 5.10 Gaussian Splats (Spark).

---

## 2026-12-05: 1.14.0 shipped

On the maintainer's "ship it" and "merge it": PR #24 squash-merged as 598a3eb9, tagged `v1.14.0`.
Before the merge, on his ask, the Live2D examples moved from Hiyori to Natori and gained arms from
Pose (54182058, see below). latch.design serves it (the examples chunk has Natori Talks, Cubism
Core is served, no console errors on load). The tag's Release run passed: nine desktop downloads
on the GitHub release.

Still his, needing a camera or mic: Live2D Face Puppet (face and arms) and Natori Hears You.

---

## 2026-12-05: 1.14.0 on `release-1.14.0`: Live2D, listening examples, load errors that say why

1.12.0 and 1.13.0 shipped on web and desktop on the maintainer's "ship it". `release-1.14.0`
branches from main after 1.13.0 (c9243e30).

- **ca8728f4** `engine/lazyModule.ts`: the maintainer's "spark fountain doesnt work" was a tab left
  open across the 1.13.0 deploy (the old chunk names 404 and come back as index.html, "MIME type
  text/html"). Particles 3D and Speech Actions retried the import every frame and failed silently;
  now the node says "Couldn't load … reload the page" and tries again after 10 s.
- **6d4d6e8c** Audio Classifier **Scores** output (every class with its score);
  `MediaPipeService` asks for all classes (`maxResults: -1, scoreThreshold: 0`) and the node
  applies its own limits, which had stopped working.
- **76ec4694** `PortColumn.vue`: the MediaPipe nodes draw every port from their definitions
  (hand-written port lists had left Scores off the node).
- **32db0239** five listening examples (Voice Costume, Clap On Clap Off, Whistle Lift, Quiet When
  We Talk, What the Room Hears), run against scripted classifier output in
  `tests/unit/data/listeningExamples.test.ts`.
- **Live2D node** (`registry/characters/live2d/`), per the maintainer's "continue live2d":
  - Framework **5-r.4** vendored verbatim plus `// @ts-nocheck` (`src/renderer/vendor/cubism-framework/`,
    `scripts/vendor-cubism-framework.mjs`). Core **5.1.0** served from `public/vendor/live2d/core/`
    (his "its fine if we host that live2d file").
  - Why not 5-r.5: the CDN's Core is 5.1.0, and 5-r.5 calls Core 6 (`csmGetMocVersion(bytes)`),
    which is only in the SDK download behind Live2D's click-through. Loading Hiyori failed with
    "reading 'byteLength'". 5-r.4 reads models up to Cubism 5.2. Moving up is in the vendor README.
  - Traps: the vendor folder has its own `tsconfig.json` (Vite/oxc takes the nearest one; LATCH's
    ES2022 define semantics left `CubismShaderSet` fields undefined); Core must be loaded before
    the runtime chunk is imported (the Framework reads its constants as modules evaluate); Core
    is wasm2js and starts after its script runs, so `loadCore` polls `csmGetVersion`.
  - Each frame follows the 5-r.4 sample's order (motion, blink, expression, look, breath,
    physics, lip sync, pose); tracked-face and Params values are written after the expression.
  - Signs checked on Hiyori with Params: +AngleX turns to the viewer's right, +AngleY looks up,
    +AngleZ tilts clockwise (the first draft had roll backwards), EyeLOpen is the eye on the
    viewer's right.
  - 1280 × 720 by default like the generators: Blend draws at A's size, so a square character
    over a 16:9 background was stretched. X/Y are scaled by Zoom (CubismMatrix44's `translate`
    and `scale` set, not multiply), so −0.7 frames the face at any zoom.
  - **Blend `over` mode** (index 13) to put it on a background; its test runs the shader's
    arithmetic in JS.
  - Examples: Live2D Face Puppet (camera), Hiyori Talks (checked live: Bellows' jaw rests at 0.23,
    so a Remap 0.25–0.6 → 0–1 shuts her mouth at rest), Hiyori Hears You (mic; scripted-classifier
    test). Face Puppet and Hears You weren't run live: camera and mic prompts are the maintainer's.
  - Tests: `logic.test.ts` (mapping, names, zip/URL files, Core start-up), `node.test.ts` (runtime
    stood in for: load order, overtaken loads, easing, notes, release on resize and delete),
    `vendor.test.ts`. Mutation-checked: every guard in the node and the roll sign.
- **Found, not fixed** (older than this work):
  - Function node: a returned object is spread onto outputs by key, but the node has only Result
    and Error, so `return { a: 1 }` reaches nothing and Result keeps its last value. Its tips say
    so; changing it changes saved flows, so it's the maintainer's call.
  - Examples search: a fuzzy match over name and description; "Hiyori" matches 47 of 98, and
    grouping by interest drops the ranking, so the examples named Hiyori are buried.
- **Cold review** (one reviewer, code only): no high-severity bugs; three Live2D findings fixed
  with tests (each mutation-checked): a failed model switch kept showing the old model as ready,
  with its lists (now unloaded on failure); a group Play could pick a motion whose file hadn't
  loaded and do nothing (`pickMotion` picks only loaded ones; a failed Play says why); Stop or
  delete mid-load could register a dead context with the Framework's shader map (stale checks
  before the renderer starts and before the model is kept; not unit-testable without WebGL,
  checked in Chrome that loading, a 404 and reloading still work). Not changed: a URL-loaded
  model's paths may point at any host (GET only, the bytes are only parsed): could be limited to
  the model's origin later.
- **Natori instead of Hiyori** (his ask, after PR #24 opened): the examples load Live2D's Natori
  (a man in a suit, same Free Material License, same pinned CubismWebSamples commit; moc v1, so
  Core 5.1 reads it), and Talks speaks with `narrator-male`. **Arms** (his ask): the Live2D node
  takes Pose's Landmarks (`pose` input, `armParams`/`ARM_RIGS` in drive.ts) and Face Puppet wires
  Pose. Arms aren't standard in Live2D, so only known rigs move; checked on Natori by Params, by
  pixel diff and by eye: his right arm is set A (ParamArmAR01 +30 out to the side, AR02 -40
  folded), his visible left arm is set C (hand across the waist; ParamArmCR02 +30 lifts it, no
  raise), sets B/D/E hidden by his pose3. Hiyori and Haru have only switch-style arm params; Mark
  wasn't checked so isn't listed. Live arm tracking needs a camera (his).
- **Open:** the release needs his word (PR #24).

---

## 2026-12-04, night: 1.13.0 kiosk built on `release-1.13.0`, projection mapping category

`release-1.13.0` branches from `release-1.12.0` (188fc0ca); 1.12.0 still waits on the maintainer's
word, so 1.13.0 ships after it. Nothing is pushed.

- **5493e103 kiosk** (INSTALLATIONS_PLAN K-items): `src/main/kiosk.ts` (window, keys, exit chord,
  watchdog: crash or 10 s stall → reload, 5 restarts in 10 min → leave and say why; settings in
  `userData/kiosk.json`; login item), `src/main/devices.ts` (remembered serial/HID by USB id;
  `setDevicePermissionHandler` installed only while kiosk runs, since it then overrides Electron's
  own grants), `services/kiosk.ts` (renderer: open, play, perform, beat only while frames move),
  Settings → Kiosk, DMX Out adopts its saved USB id only in kiosk. User guide `docs/KIOSK.md`.
- **K1 soak harness** `tests/unit/soak/` (`npm run test:soak` = 60 simulated min per flow, with
  `--expose-gc`). A leaky control node proves it catches leaks. A 30-min-per-flow run passed
  (10 device-free examples, ~17 min wall).
- **1de03205** the maintainer asked mid-session: Corner Pin, Mesh Warp, Edge Blend moved to a new
  `projection` drop-in category (Test Pattern, Output Window `alsoIn`), three new examples (Two
  Faces of a Box, Warp a Curved Surface, Two Projectors, One Picture); all three checked live in
  Chrome against a production build.
- Mutation checks: every kiosk/devices guard tested fails its test when removed.
- **Cold review** found 8, all confirmed and fixed with tests (each mutation-checked): keep-awake
  lost at launch and on every restart (power.ts releases on navigation; the beat takes it again);
  the kept-alive EditorView's window shortcuts acted under the panel (a pre-existing bug outside
  kiosk too: Cmd+A, Backspace deleted nodes); a flow with no Main Output showed the header, Stop
  and the editor (the panel is now locked like the player); a second start saved the null menu;
  giving up on a stall left a frozen page; macOS kiosk disables the power-key Shut Down panel and
  Force Quit (Electron 43 `SetKiosk` source, so `docs/KIOSK.md` now says so); DMX Out adopted the
  only allowed port without a saved id, or an open one (now only its saved id, never an open port);
  a remembered serial number now must match. Also: the reason is said once across reloads
  (sessionStorage), Windows `session-end` lets the window close, and **the soak's state count had
  never counted** (hooks lacked a size; `LifecycleHooks.size()` added). The control now checks state
  and timers separately.
- **Not done**: a live kiosk run on the maintainer's display (needs his OK; it takes over the screen
  and keys).

---

## 2026-12-04, earlier: decisions 32–39, desktop releases unblocked, 1.12.0 built on `release-1.12.0`

The maintainer signed Apple's agreement and settled the open calls. His words are quoted in
`plans/INSTALLATIONS_PLAN_2026-12.md`; the decisions are roadmap §6 rows 32–39.
- Player origin: not now.
- Live2D: go.
- DMX: build it.
- Bundled CLASP: plan it.
- The rest ("whatever makes sense"): kiosk is built; the update notice never reloads by itself;
  dirty mode stays off (deleting it is W6).

**Desktop:** the v1.11.0 Release run's macOS jobs were re-run and notarized. v1.11.0 is the latest
GitHub release with every platform, the first desktop release since 1.5.0. update.electronjs.org
serves it (darwin-arm64 and darwin-x64 resolve to the right zips; 204 when up to date).

**Housekeeping:**
- Deleted 21 local branches that are ancestors of main (`git branch -d`). Kept the 32
  squash-merged ones: main has changed their files since, so they can't be proven contained.
- Removed clean scratch worktrees.
- The main checkout is still on `release-1.12` (pre-1.10.0 code) for his dev server. Moving it to
  main needs `npm install`; his call.

**Order** (`plans/INSTALLATIONS_PLAN_2026-12.md`):
- 1.12.0: desktop updates, DMX, Character Chat items.
- 1.13.0: kiosk + K1, with remembered devices: Electron keeps serial grants for the session only.
- 1.14.0: bundled CLASP. CLASP's release has `clasp` (router via `server`) and `clasp-service`
  (JSON stdio bridges). The release build lacks sACN and USB DMX (`full` feature); ask the
  maintainer for a CLASP release with them when we get there.
- Then Live2D, then the After-1.11.0 list.

**1.12.0 on `release-1.12.0`** (local, unpushed):
- 34fa5395 desktop updates (`src/main/updates.ts`):
  - macOS: autoUpdater from update.electronjs.org, restart offered, saving first.
  - Windows/Linux: a notice that opens the release page (zips/deb: no updater can install them).
  - The renderer can't pass URLs.
- ed28cbd3 DMX Out + DMX Fixture:
  - Interfaces: ENTTEC Pro label 6, DMXKing 100/101, Open DMX with a break; frames as node-dmx's
    drivers send them.
  - Ports kept per `resourceKey` for the session.
  - Blackout on Stop; retry after unplug; holds the engine awake.
- b7dc04d7 Character Chat: too-long conversations are retried with half the history (×3); cards
  over 20 MB are refused.
- 675fc156 Breathing light (DMX) example.
- 9b6a1640 the cold review's fixes (below); then "Prepare 1.12.0" (CHANGELOG, version).
- 0b461177 one label style (`AUDIT_2026-12-04_ports-labels.md`; boolean outputs sending 0/1 is open for the maintainer).
- Gates at 9b6a1640: typecheck 0; lint 0 errors (46 warnings); 494 files, 5055 tests.

**Checked:**
- Packaged app at a faked version 1.10.0, scratch profile. The macOS updater fetched the real
  1.11.0 zip and rejected it (ad-hoc signature ≠ Developer ID: correct). The notice fell back to
  "LATCH 1.11.0 is available (you have 1.10.0)" with Download, read through the app's own
  DevTools port.
  - The run created `~/Library/Caches/com.lumencanvas.latch{,.ShipIt}` (born during the run,
    removed after). The real `Application Support/latch` was untouched (last change Nov 30).
  - Lesson: never `screencapture` the whole screen; it captured the maintainer's other sessions
    (deleted unread). Read the app through `--remote-debugging-port` instead.
- Production web build in Chrome: the DMX nodes load, wire and run at 65 fps. DMX Out says
  "Choose the interface". No console errors. The scratch flow was deleted (store, IndexedDB row,
  broadcast).
- Not checked: DMX on real hardware (the maintainer's), and the serial chooser (a browser prompt).

**Cold review** (one reviewer, given the code only). Six confirmed findings and five to look at.
All are fixed in 9b6a1640 except the one marked otherwise. Each fix has a test that fails without
it (checked by reverting `dmx-out/node.ts` to the reviewed version, and by mutations elsewhere).
- DMX Out:
  - Stop's blackout was discarded: `port.close()` throws away queued data (WICG spec). It is
    now flushed with `writer.close()` first.
  - Any rate over 30 sent 30 fps on 60 Hz ticks. The schedule now steps by the interval.
  - Open DMX's 1 ms `setTimeout` break ran about once a second when the tab was hidden. It is now
    a 200 µs spin on a real clock, and Open DMX sends at most 30 fps (a frame is ~23 ms on the
    wire).
  - A stuck write held the port until reload. Writes and the blackout now time out after 1 s,
    then `abort()`.
  - Stop and Play during an open failed with "already in progress". Opens and closes of a port
    are now serialised.
  - A replugged interface may be a new port object. On a failed open, the one same-VID/PID port
    from `getPorts()` takes its place.
    **Unverified on hardware.** The test fakes the new object.
- Updates:
  - Restart ran even when saving failed. Saving must now return true.
  - One failed macOS check turned updates off until relaunch. The daily check now re-arms it.
  - The notice named a newer published version, not the one downloaded. It now uses the feed's
    name (`v1.12.0`), falling back to the version asked for.
  - A notice could pop up mid-performance. It now waits until `performOutputId` clears.
- Character Chat:
  - `quota`/`exceed` retried disk, GPU-buffer and rate-limit errors. The match is now narrowed
    to "input is too long" phrasings.
  - The 20 MB cap read the whole body first. The body is now streamed and cancelled past 20 MB.
- Checked fine by the reviewer:
  - update IPC (no renderer arguments, `handleTrusted`, URL prefix);
  - frame bytes;
  - imported flows can't reach a chosen port;
  - keep-awake release;
  - chat retries don't chain.

---

## 2026-12-04: 1.11.0 shipped

On the maintainer's "ship it": PR #21 squash-merged as 6613f26b, tagged `v1.11.0`. latch.design
serves it: 396 nodes, Speech Actions and Character Chat registered, the Boxy card served, no
console errors on load. All PR checks passed, including the four Electron builds. The desktop
Release workflow for the tag runs as before; publishing desktop builds still waits on Apple's
agreement (notarization).

Post-release audit: `AUDIT_2026-12-04_1.11.0-release.md`. Live checks pass. The tag's desktop run
failed on macOS notarization again (Apple's agreement), so desktop stays on 1.5.0. Two low items
were added to the plan (Chrome's input quota for Character Chat, a card size cap).

A pass over every request this session found none left undone. Two are waiting on the maintainer:
the Mirror Me head with a real camera (fixed in 1.10.2), and a live chat reply on a downloaded model.

Next, in order: `plans/NEXT_STEPS_2026-12-04.md` "After 1.11.0".

---

## 2026-12-04: 1.11.0 built on `release-1.11.0`

On the maintainer's "ultrathink audit then continue": an audit of the AI-loading commits, then plan
sections A–D of `plans/NEXT_STEPS_2026-12-04.md` (now marked done there, with what changed).

**Commits** (after 5a5edb4c)
- 8a824740 — An inference that runs out of memory says to unload models in the AI Model Manager or
  reload.
- 6353f8e1 — A1: the one-time panel upgrades are marked done when a later save succeeds.
- dc54b2dc — A2: "LATCH was updated" with Reload (saves first) when a deploy replaced a chunk; "Part
  of LATCH didn't load" when the server still serves this build. Never reloads by itself.
- 5339c2ab, e2b39972 — A3: patch/minor updates (vue 3.5.47, vite 8.4.1, electron 43.9.1, …);
  `import.meta.dirname` in the Vite configs.
- e3f8d1f9 — **Feedback inputs.** A wiring loop silently stopped every node on it and after it
  (Kahn's sort drops them, with a console warning only). Text to Speech's own barge-in tip wired
  one. `PortDefinition.feedback` takes a wire out of the order (it reads the previous frame); loop
  nodes now get a badge saying why they don't run. Speech to Text's Talking is one.
- 1db2fd6f — B: **Speech Actions** (`@hackbuild/act` 0.1.4, exact); Text to Speech's **Spoken**
  (Kokoro progress, system-voice word boundaries, or an estimate); the Avatar's **Expressions**.
  Also fixed: a cancelled utterance's late `end` cleared Speaking for the next one.
- ba852f95 — C: **Character Chat** (`@hackbuild/character` 0.1.5, exact; wasm inlined). The engines
  take a whole conversation (`messages`). The greeting goes in the system prompt, and the sent turns
  start with the person and alternate (Gemma/Mistral templates refuse otherwise). Boxy's card is a
  CC0 sample.
- c691bb60 — D: **Talk with Boxy**. Lip Sync follows words (Text, Spoken, Speaking) for voices it
  can't hear. Speech Actions' Expressions/Clips and Character Chat's Actions are feedback inputs
  (each closes a loop in real wiring). The starter guard now fails a starter with a wiring loop.

**Checked**
- Gates at 2fbf74e0: typecheck; lint 0 errors (46 warnings); 491 files, 5,009 tests; build:web.
- Production build in Chrome (:5211): Talk with Boxy runs every node at 67 fps; Play loads the card,
  the greeting goes through Speech Actions to the system voice (13 word boundaries, volume 0), and
  Boxy's mouth moves and closes after. Scratch flow deleted from the store and IndexedDB.
- The update notice, on a simulated deploy; the packaged desktop app (Electron 43.9.1) boots
  (app://latch, isolated, WebGPU, 394 nodes then). Its CSP allows the character wasm and card
  fetches (read, not re-run).
- Not checked live: a chat reply (this Chrome's built-in model is "downloadable", a multi-GB
  download, not started; covered by unit tests through chatRuns), Kokoro (GPL opt-in is the
  maintainer's).

**Cold review** (one agent, given the code): four bugs, all in the new character nodes; fixed in
2fbf74e0, each with a test that fails without it.
- Character Chat: a lorebook with a non-text key made every Send throw (unanswered turns piled up).
- Speech Actions: a tags-only reply never acted with a voice wired.
- Kokoro: Spoken stopped short when the last piece had nothing to speak (an emoji, `*waves*`).
- Lip Sync: a reply streaming in mid-sentence moved the mouth to the new words; a stale Spoken
  without Speaking moved it with no voice. Word mode now needs Speaking.
- Its low-confidence note (a late vocabulary losing the greeting's tags) didn't hold: the reply is
  re-fed. Following it found a real one: Done for the same text again (Reset's greeting, a repeated
  reply) was ignored, so it wasn't spoken. Fixed in the same commit. `act`'s 2.5 s gesture cooldown
  is by design.

**Seen, not changed**
- Unloading a model in the AI Model Manager while a run uses it disposes it under the run.
- The main AI worker has no out-of-memory restart (the generative one does).
- `npm audit`: dompurify, glob, image-size, minimatch; all pre-existing, all dev/build tools.
- `@hackbuild/presence`'s `captureGazeRest` (opt-in) could improve gaze later.
- Gestures: Motion holds a one-shot clip's last frame, so Talk with Boxy has none (plan, After 5).

**Prepared:** version 1.11.0 and its CHANGELOG entry.

**Next:** ship 1.11.0 on the maintainer's word (merge, tag, deploy). Still his: whether the update
notice should reload by itself, and whether the AI fixes go out first as 1.10.3.

---

## 2026-12-04: AI model loading fixed on `release-1.11.0` (local, not pushed)

On the maintainer's "plan out next steps then carry it out", interrupted by three reports from
latch.design. The plan is `plans/NEXT_STEPS_2026-12-04.md`. The reports came first:
- Janus loaded for Text to Image, then for VLA, gave "every rung failed … (unknown)".
- Text to Image then failed with `std::bad_alloc`.
- Image nodes "meant to work with webcam" take image data, not a texture.

**Causes**, found and checked on a production build in Chrome:
- **Double load.** Text to Image and VLA cached Janus under different keys, so the second load was a
  second 2.4 GB copy in the generative worker.
- **Out of memory, hidden.** The copy didn't fit the worker's one wasm heap (4 GB at most). The
  ladder's message kept each rung's kind ("unknown") but not its error.
- **A leak that broke Generate.** transformers.js doesn't release the sessions of a load that fails
  partway, so Generate then couldn't create its small sampling sessions.
- **Interfering runs.** Sharing a model let two tasks run on it at once: VLA answered "TheThe…"
  while Text to Image drew, and the picture crawled.
- **Extra download.** Every Janus load fetched `language_model_quantized.onnx` (1.24 GB) it never
  uses, 3.4 GB in all. transformers.js 4.3 lists files for its progress count by session key
  (`model`) but loads them by file name (`language_model`).
- **Wrong port type.** Caption, Classify, Detect Objects and VLA typed their Image input `data`, so
  only a Texture to Data node in between could feed them.

**Commits** (on top of the plan, a2086a60)
- bb6cc6d5 — `services/ai/modelCache.ts`:
  - models serving several tasks load once;
  - loads in flight are shared;
  - an entry stays until its last task lets go;
  - failure messages carry each rung's error;
  - an out-of-memory load replaces the generative worker.
- 4da96aea — The four nodes take a texture; Narrated Camera wires the Webcam straight into VLA.
- 94aab0cb — One inference at a time per cached model.
- 7e3de968 — `sessionKeys.ts`: per-file precisions carry the session key as well; checked against
  transformers.js's own `get_model_files`.

**Checked in Chrome** (production build on :5211; scratch flow and the 2.4 GB of weights deleted
after)
- Text to Image and VLA loading Janus at once share one load and its progress.
- Captioning then loads in 51 ms.
- Generate draws while VLA answers sensibly about a test pattern wired straight in.
- After 7e3de968, one load stores 2.2 GB and no 8-bit language model.
- Gates: 486 files and 4,869 tests; typecheck; lint with 0 errors.

**Next** (the plan's order)
- A1, the panel-copy flag.
- A2, the update notice.
- A3, dependency updates.
- Then Speech Actions, Character and the Talking Head.

Whether these AI fixes ship sooner as a 1.10.3 patch is the maintainer's call.

---

## 2026-12-04: 1.10.2 audited and prepared (`release-1.10.2`)

On the maintainer's "get to a point where u can confidently publish whats done to production".

**What's in it**
- `release-1.10.2` was fast-forwarded to the refactor stack's head, so 1.10.2 = W1–W3 (minus dirty
  mode, his call) + the W4 refactor 3.1–3.6.
- vue-router 5 (`toolchain-router5`, rebased).
- Five fixes from the release audit.
- "Prepare 1.10.2": version and CHANGELOG.

**The audit** (`AUDIT_2026-12-04_1.10.2-release.md`)
- Every pinned CDN file was checked live (142 files, all match).
- All 1.10.2 tests survive the refactor.
- A clean `npm ci` works.
- Chrome checks on the production build, the player included.
- A real 1.10.1 → 1.10.2 upgrade with both tabs open.
- One cold review; its findings were then re-checked.

**Fixed**
- Flows sharing node ids keep their Control Panel after the upgrade (one-time copy).
- Held fader, XY pad and trigger let go when Edit Layout turns on.
- CLASP Video Send no longer leaks its client after a Stop mid-handshake.
- A `SubflowNameDialog` test flake (Vue's same-millisecond event guard).

**Seen, not changed:** see the audit. Mainly, there's no `vite:preloadError` handler, so tabs open across a deploy need a reload.

**After the deploy**
- The maintainer reloads Mirror Me and checks the avatar's head with a real camera; the head fix ships in this release.
- Desktop builds stay blocked on Apple's agreement.

---

## 2026-12-04, later: W4 refactor 3.5–3.6, reviews 4 and 5 (`refactor-clasp` → `refactor-cpview`, local)

Branch order continues: … → refactor-editorview → refactor-clasp (3.6) → refactor-cpview (3.5).
- **Review 4** (cold, 3.2 + 3.4): the engine split preserves behaviour (a long differential run
  against the pre-split engine gave identical traces). One parity break fixed (c08d6a64): a second
  Ctrl+G with the subflow dialog open put focus back in the name before the dialog became a
  component, and does again. It noted the frame-trace test covers no frame driver, dirty mode or
  coercion; older tests cover those.
- **3.6** (7c95032e): `engine/executors/clasp.ts` (1,752 lines) → `clasp/connections.ts`,
  `messages.ts`, `video.ts` and `index.ts`. Moved verbatim; same import path and exports; one lazy
  chunk of the same size.
- **3.5**: characterization first (f1dac4db: tile drag/resize/keys, fader, XY, trigger, scope loop,
  output tiles, perform mode). Composables `useTileLayout`, `usePerformMode`, `useScopeTiles`,
  `useOutputTiles` (ec260730). Tile components `components/controlPanel/{FaderTile,XYPadTile,
  TriggerTile}.vue` with their styles (0d5a672a). ControlPanelView: 2,117 → 1,477 lines.
  - The scope and output canvases stay in the view: they share one loop and one surface
    subscription per tile, and as components each would run its own loop.
  - No ExposedControlTile: it would only wrap ControlRenderer.
- **Review 5** (cold, 3.5 + 3.6): the CLASP split, the composables and the CSS fix preserve
  behaviour. Two breaks in the tile components, both fixed:
  - 1deb10bd: tiles read their value as last set, as the store read did; scripted events no longer
    leave the trigger stuck on.
  - b7198b03: each held fader and XY pad follows only its own finger. Before 3.5 the last one
    pressed took the drag, and after 0d5a672a both followed every finger.
- **Bugs found on the way** (in 1.10.2 and shipped versions; candidates for a cherry-pick):
  - 60e27960: each tile carried its bare node type as a class, so the pad's `.xy-pad` rule made
    XY tiles `position: relative`. A second XY tile stacked below the first instead of sitting at
    its cell. `.exposed-control` also cut exposed tiles' padding. Seen in Chrome. The class is now
    `tile-<type>`.
  - 39ac6b7a: Stop during a frame left a CLASP connection reconnecting in the background until
    reload. In Chrome, `import()` of a loaded module lets a queued click run first, and the nodes
    imported their module on every call. Now the module loads once (`lazyClaspExecutor` in
    `claspRuntime`), and a first call that loads across a Stop starts nothing. Reproduced on the
    pre-split build, fixed and Chrome-checked.
- **Chrome** (prod build, `vite preview` :5198):
  - fader and XY drags, edit-mode tile drag, Play (the scope draws at 60 fps);
  - perform mode, and Escape back to the editor;
  - the moved tiles' computed styles match the old rules;
  - CLASP: chunk loads, backoff, Stop ends it.

  Scratch flows deleted (store, IndexedDB, broadcast).
- **Seen, not changed:**
  - Deleting a flow leaves its panel entries in localStorage until the Control Panel next mounts
    (same family as audit §5 #9).
  - Since 0d5a672a, the tiles' window listeners run before `useTileLayout`'s, the reverse of what
    ec260730's message says. It changes nothing: the drags are separate.
- Gates at refactor-cpview (b7198b03): typecheck; lint 0 errors / 46 old warnings; 481 files /
  4,836 tests; vite build; `docs:nodes`/`docs:llm` no diff.
- **Next:** the stack waits on 1.10.2. The maintainer decides whether to cherry-pick 60e27960 and
  39ac6b7a into it.

---

## 2026-12-03, later still: third review of 1.10.2 (`release-1.10.2`, local)

A cold reviewer read the second review's fixes and refactor 3.3. Five bugs and risks, all fixed
with tests (`AUDIT_2026-12-03_1.10.2.md` §5):
- f6e5f0d9: a saved subflow wire now waits while its node is deleted, comes back into an input that
  had other wires, and survives undo/redo of a switch; only deleting it on purpose forgets it.
- fad40eb9: another tab's delete keeps a flow this tab is still writing (as unsaved changes, with
  the note) and never deletes stored rows (it could remove a third tab's save).
- 990aefa4: deleting from the Properties panel keeps the node's panel tile for undo.
Ship 1.10.2 still needs the maintainer's word. Refactor stack rebased on it.

---

## 2026-12-03, later: W3 items 2–3 and a second review (`release-1.10.2`, local)

Maintainer: "audit and continue". Record: `AUDIT_2026-12-03_1.10.2.md` §3–4.
- **W3 item 3** (ef1e4c01): each flow saved with its own connections, writes in order with deletes.
  **W3 item 2** (9c7a131d): undo/redo apply only the recorded step; subflow port wires come back
  with the port. Blank Max Tokens, second round (2935f071).
- **Second cold review**: 2 bugs, 2 risks, all fixed failing-first (d07cf347 canvas deletes and drawn
  wires are undo steps, through `useGraphEdits`; 71d72f88 stale saved subflow wires; ad74a4d4 a
  copy's connections through a failed save, writes of one flow in order, a remote delete over a late
  write). Its nits are in the audit's §3.
- **W4 refactor** (branches stacked on this one, local): 3.1 done (`flowDoc`, `subflowOps`,
  `flowImportExport`; first review: no bugs, one risk fixed above); 3.3 done (`stores/controlPanel.ts`,
  then entries flow-aware), on `refactor-controlpanel`. Each rebased on the fixes above.
- **For the maintainer:** ship 1.10.2 with these? (his word: push, PR, merge deploys latch.design).
  W3 item 4 (dirty mode) is his call.
- Gates (release-1.10.2 at ad74a4d4): typecheck, lint (0 errors, 46 old warnings), 466 files / 4,726 tests, vite build.
## 2026-12-04: W4 refactor 3.1–3.4 (`refactor-codekey` → … → `refactor-editorview`, local, stacked on `release-1.10.2`)

Branch order: refactor-codekey → refactor-flowdoc → refactor-subflowops → refactor-controlpanel →
refactor-engine → refactor-editorview. Each step behind characterization tests; every gate green at
each head (lint 0 errors / 46 old warnings; 479 files / 4,819 tests at refactor-editorview; build;
`docs:nodes`/`docs:llm` no diff). Rebased twice onto the release fixes (the subflow-wire stash now
lives in `stores/flows/subflowOps.ts`, taking a `getDefinition` so the module reads no store).
- 3.1: `stores/flows/subflowOps.ts`, `services/flowImportExport` out of `stores/flows.ts`.
- 3.3: `stores/controlPanel.ts` out of `stores/ui.ts` (1,093 → 496); entries carry their flow in
  memory (never saved). Chrome-checked (expose, tile drag, auto-layout, scenes, reload, duplicate,
  two flows with the same node ids). The third 1.10.2 review read it: behaviour-preserving; one
  saved-data difference kept (audit §5 #9).
- 3.2: `engine/context.ts`, `graphIndex.ts`, `frameDriver.ts`, `dirtyMode.ts` out of
  `ExecutionEngine.ts` (1,296 → 835), behind a frame-trace snapshot (`engine-trace.test.ts`). Public
  API unchanged (re-exports). The run-generation test reaches the frame runner on the driver.
- 3.4: `useClipboardActions`, `useSubflowActions`, `useWireSuggestions`, `useNodeDrop`,
  `useSnippetPlacement`, `useEditorShortcuts`, `components/canvas/SubflowNameDialog.vue` out of
  `EditorView.vue` (1,800 → 927), each with tests (the view had none). Chrome-checked: starter card
  insert/undo/redo, copy/paste/duplicate/delete/undo, wire dropped on empty canvas → picker → wired
  node, sidebar drag and tap-to-add, subflow dialog (focus, Enter), open, unpack/undo, example
  placement; no console errors.
- Seen, not changed: after inserting a starter or making a subflow the canvas ends with nothing
  selected (Vue Flow's selection sync overrides the store's); ⌘E straight after a click can miss the
  selection.
- Next: 3.5 ControlPanelView, 3.6 clasp executors; then a cold review of 3.2 + 3.4.

## 2026-12-03, later: W4 refactor begun (`refactor-codekey` → `refactor-flowdoc`, local, stacked on `release-1.10.2`)

Per REFACTOR_PLAN_2026-12 (characterization first, one change per commit, cold review, Chrome check):
- §2 shared pieces: `codeKeyOf` in flowTrust replaces six copies (b8ed1f9); `utils/download.ts`
  (`downloadBlob`/`downloadText`/`fileSlug`) for flows, all flows, player file, recordings (e6b84bc;
  before it, 92cafef makes flow/player downloads keep their URL a minute like recordings);
  `useLabelEditing` for BaseNode + PropertiesPanel (da941ef, tests through both components);
  `firstInnerError` in the engine (059db34, plus the missing instance-error test). Cold review: no
  bugs; one stray comment removed (5d52a97).
- §2 nodeData: not extracted. Both load paths already share one migration source; the plan's
  "different behaviour" came down to malformed version stamps in files, fixed on its own (38db123:
  a file node at version 0/−3/1.5 now migrates from 1, as IndexedDB loads do). `resolveVueFlowType`
  is already one rule (nodeTypeIds); the one difference left: a node saved as type `default` keeps
  it on IndexedDB load. Not changed.
- 3.1 first step: `services/flowDoc.ts` (flowStateToDoc, docToFlowState, unimportable,
  migrateStoredNode, Subflow parameter controls; 323 lines) out of `stores/flows.ts` (2,059 → 1,754),
  behind a round-trip snapshot test (c9c57cb, ba61d0e). Checked in Chrome: Starter Flow import,
  export, re-import, reload from IndexedDB.
- Found on the way, existing behaviour: a file lists nodes sorted by id, so re-importing reorders
  them in the editor (z-order). Left as is.
- Next: 3.1 `subflowOps` (≈600 lines of subflow actions) and `flowImportExport`, then 3.3 Control
  Panel store (flow-aware entries), engine 3.2, views.

## 2026-12-03, late: 1.10.1 shipped; W1–W3 and the real head-missing cause (`release-1.10.2`, local)

Maintainer: "read [the kickoff] and proceed"; mid-session "avatar still has head missing"; then "keep
going and audit … keep going on all remaining work" (with Mirror Me open on latch.design, read only).
Record: `AUDIT_2026-12-03_1.10.2.md`.
- **1.10.1 shipped** on his word (#19, 836b469). Everything below is on `release-1.10.2`, local, not
  pushed: W1 per-item export secrets (1303c7e); W2 runtime pinned by SHA-256: MediaPipe, ONNX Runtime,
  Kokoro (8ab2be4), EmulatorJS file by file (4d22f2e) plus a fresh ROM URL per Load (200d492), WebLLM
  model libraries by commit + hash (b8ec73a), the @hackbuild CDN loaders out of reach (e6dd32c); W3
  item 1, fresh ids for re-imported nodes (2aa53fa). Desktop: the packaged app's CSP checked with the
  pins (build with `npm run package`; plain `electron-forge package` reuses a stale `dist-electron`).
- **Head missing, real cause** (96b7c7d): Face Mesh's head angles were NaN for every face since
  January (tasks-vision's matrix is `{rows, columns, data}`, read as a plain array; the service typed
  MediaPipe as `any`). Face → Avatar eased the NaN into the neck/head bones and the pose layer could
  never restore them. Seen in his tab (bones and `headRotation` NaN). The 1.10.1 Lean change was a
  real but different fix; the NaN was missed because that check ran MediaPipe beside the app, not
  through its Face Mesh path. Typing the tasks from the package found Audio Classifier never reporting
  (array of per-chunk results; wrong sample rate): fixed too. NaN guards in Face → Avatar, Body →
  Avatar and the pose layer. Face Mesh's Pitch/Yaw/Roll now say which way is +.
- **Cold review** (one reviewer): no blockers; 6 fixed with failing-first tests: Max Tokens was
  treated as a secret (exports emptied it → 0 tokens), EmulatorJS retry after a script failure and
  per-instance refusal reports, an unreadable cached runtime file, Catch Errors entries across an
  import's flows and inside subflows, merge import's duplicate flow ids and the Starter Flow opening
  the old copy. Checked in Chrome (:5198 preview of the branch).
- **For the maintainer:** ship 1.10.2? (needs his word: push, PR, merge deploys latch.design). After
  the deploy, reload Mirror Me and check the head with the real camera (not checked here with a live
  camera). His dev server on :5173 runs `release-1.12`, which predates the 1.10.1 fixes.
- **Open:** W3 items 2–4; (the blank Max Tokens in old exports and player links: fixed, 22189147);
  W4 refactor (REFACTOR_PLAN_2026-12) not started.
- Gates: typecheck, lint (0 errors; 46 old warnings in untouched tests), 462 files / 4,698 tests, vite build.

## 2026-12-03, end: decisions 28–31, plans, kickoff for a fresh session

Maintainer: credentials may be included in exports if the person wants ("a modal that asks them");
plan the large-file split with separation of concerns, reuse and parity; framing latch.design is fine;
pin downloaded runtime, don't host it; turn it all into a kickoff prompt with a plan.
- Recorded as roadmap §6 rows 28–31. Checked first: every Copy/Export path already goes through the
  ask (`ExportSecretsModal`), and "Include them" keeps password fields and credentials in text; W1 adds
  the list and a per-item choice. Runtime downloads inventoried (W2's table): pinned already: FFmpeg
  core, kokoro-js, weights, Silero, htdemucs, Basic Pitch; not yet: MediaPipe WASM, onnxruntime-web dev
  build, transformers 3.5.1 dist, EmulatorJS, WebLLM model libs, `@hackbuild` default CDN loaders.
- New: `plans/NEXT_STEPS_2026-12-03.md` (work order W1–W6, release mapping), `plans/REFACTOR_PLAN_2026-12.md`
  (shared pieces first, then `flows.ts`, Control Panel store, engine, EditorView, ControlPanelView,
  `executors/clasp.ts`; parity rules and Chrome checklists), `handoff/NEXT_SESSION_KICKOFF.md`
  (replaces the July one, archived).

## 2026-12-03, night: full sweep of the codebase, architecture, security and runtime (`post-1.10.0`)

Maintainer: "audit that work and the entirety of latch and the overall architecture and codebase …
check for monolithic files … fix anything that should be fixed". Record: `AUDIT_2026-12-03_full-sweep.md`.
- Measured here: import graph from the entries (20 unreachable files), cycles (9, harmless), leak scan
  over 474 node files (clean), lint/type escapes, untested nodes (58), dependency health. Three
  reviewers given the code: today's fixes, the core runtime + persistence, the security boundary.
- **Fixed** (each with tests that fail without it; checked in Chrome where it shows):
  - security, high: imported flows could switch their own disabled code back on through a dynamic
    control named `_codeDisabled`/`code`/`nodeType` exposed on the Control Panel (6aa5805, 5ee137f);
  - runtime, high: Stop didn't end a running frame (audio came back); a hung async node froze the
    engine for good (e890003);
  - data: a throwing `migrate()` stopped loading and left autosave off; autosave only covered the open
    flow; import accepted files failing validation (1480f2c, 0a385e5);
  - connections: MQTT Disconnect undone 5 s later; nodes dialling a reconnecting link (bogus error);
    refused publishes invisible; WebSocket close reasons (47217ef);
  - Body → Avatar lean fix: the desk case (hips hidden) and lying-down swings (bd8cbcd);
  - credentials in text left out of exports/agent reads (4b134e3); EmulatorJS pinned to 4.2.3
    (165f549); HTTP connection headers stay home (7cd46c1); nosniff (33d647f);
  - dead code: archived node components, the Pixi bridge and `pixi.js` (−4,500 lines; 0f56329,
    89c9fc7); public-exports test hardened for a busy machine (b659210).
- **Open, next release** (written up in the audit): re-importing a flow moves its Control Panel off
  the original (fresh ids for imported nodes: six id-keyed structures); undo reverting unrecorded
  changes; flow-switch and cross-tab races; dirty mode dormant; monolith splits (`flows.ts`, engine,
  EditorView, ControlPanelView + the Control Panel out of `ui.ts`, `executors/clasp.ts`), one per
  change behind tests.
- **For the maintainer:** a reach prompt for code-free imports that use camera/network (and not
  auto-running an import while playing); frame-ancestors/CSP on the web (affects embedding the
  player); hashing or self-hosting the runtime CDN code (MediaPipe, onnxruntime-web dev build,
  transformers dist); plus the earlier list (ship 1.10.1, Apple, kiosk, DMX, player origin, Live2D).
- Gates: 451 files, 4,648 tests (green under load 60).

## 2026-12-03, latest: avatars' faces blacked out under Body → Avatar (`post-1.10.0`, local)

Maintainer: "for avatar node, the avatar is blacked out in face and some other areas" (Mirror Me's
Boxy and the moheeb model). Not a material bug: Avatar, Alive and Face → Avatar render correctly on
their own and with synthetic face data. Reproduced by running real MediaPipe Pose (0.10.35) on
LATCH's own render of the moheeb model standing upright: its world depth tilts the body ~40° toward
the camera (shoulders z −0.33 at y −0.39, nose −0.53), Body → Avatar copied the lean, the avatar
bowed, and close up the camera saw the top of the head and a face turned down into shadow.
**6d339e6**: the landmarks are first turned about the side axis until hips→shoulders is upright
(side bends and limbs relative to the body kept); a **Lean** toggle (off) keeps the old behaviour.
Same landmarks after the fix: upright, face lit. Tests: a solver test with a 40° depth tilt (fails
without the fix). Full suite: 444 files, 4,623 tests (an earlier run under machine load average
50–60 from other processes timed out unrelated tests; the rerun is clean). Not checked: the
live camera (the maintainer's prompt). Worth the maintainer trying Mirror Me again.

## 2026-12-03, later: third audit pass; plans and parity evaluated (`post-1.10.0`, local)

Maintainer: "audit, update handoff, then evaluate where we are at with various plans and parity".
- **Audit of the second pass's fixes** (`AUDIT_2026-12-02_1.10.0.md` #16–19): CLASP had the same
  dropped-link bug in the Connections panel → **f68a3cd** (reports the drop; deliberate disconnects
  clear the client first). Checked and fine: an old client's late close can't trip the new
  "Connection lost" path (WebSocket detaches handlers, OSC ignores old clients, mqtt.js closes before
  `end()`'s callback); fast-failing connects can't loop (engine and BLE nodes re-dial at most every 2 s).
- **Plans and parity: `plans/STATUS_2026-12-03.md`** (checked in the code; replaces the roadmap's
  §2 tables and the parity plan's §11 as current status). In short: every planned release through
  1.13 is in 1.10.0; parity's November gap list is closed except physics, splats, depth to 3D and
  WebXR; what separates LATCH from Node-RED, Max and TouchDesigner is now platform (server I/O and
  ecosystem, multichannel audio, native video/lighting I/O), not node vocabulary. **DMX has no plan**
  since 4.6 was skipped; a Web Serial `dmx-out` (Enttec Pro protocol) needs no bridge: a decision.
  Dirty execution is built but nothing switches it on.
- Stale docs fixed: the agents index (named June's roadmap as canonical, July's kickoff as current),
  parity §11 rows, roadmap §2 pointer.
- Gates: 444 files, 4,622 tests, lint 0 errors / 46 warnings.
- **Next without a decision** (STATUS §4): 7.7 Character + `speech-actions` (Talking Head example) as
  1.11.0; then 5.9 Depth to 3D, 5.10 Splats; vue-router 5 after 1.10.1, then TypeScript 6/7.
- **For the maintainer** (STATUS §3, ranked): ship 1.10.1; Apple's agreement; kiosk/K1; DMX over Web
  Serial; player origin; Live2D licence; MediaPipe self-hosting; `pixi.js`; subflow presets/agent
  tools; hand tests.

## 2026-12-03: second pass; three live bugs fixed (`post-1.10.0`, local)

Maintainer: "audit then continue". Findings 9–15 in `AUDIT_2026-12-02_1.10.0.md`.
- One cold reviewer on `post-1.10.0` (upstream changelogs vs LATCH's use): no regressions from the
  update. Runtime checks in Chrome against production builds of `post-1.10.0` and `release-1.13` (the
  shipped Monaco 0.55.1 / mqtt 5.14) found three bugs live in 1.10.0, all older than the update:
  - **6fff89d** Code editors in Chrome dropped Space (and, inline, Enter): Monaco's EditContext input
    is a `<div>`, so Vue Flow's Space-to-pan handler and the canvas keyboard took the keys. Editors
    are created with `editContext: false`; a guard test covers every `monaco.editor.create()`.
  - **41e9173** A link the server drops (MQTT, WebSocket, OSC: close without error) stayed
    "connected" and never reconnected. Now "Connection lost" → error → reconnect.
  - **3f5d161** MQTT to an unreachable broker sat in "connecting" for good; also Last Will without
    `Buffer` (browser has none) and refused MQTT 5 publishes reported.
  - **4c70dce** TypeScript floor ^5.6 (Pinia 4).
- Gates: 443 files, 4,619 tests. c741784 fixes the `key-detect` flake (three failures across full
  runs): the audio tap tests counted 20 timer ticks for an analyser loaded by dynamic import; the
  fake tap now has `ready()`.
- **`toolchain-router5`** (local, on `post-1.10.0`): 4b04e88 vue-router 4.6.5 → 5.6.1 (no breaking
  changes outside its experimental router/data loaders; LATCH pushes named routes only). Gates OK;
  in Chrome, header buttons, Back and a reload on `/controls` route correctly, no console errors.
  Electron's hash history not run (same API). Ships after 1.10.1, one toolchain step per release;
  then TypeScript 6/7 with vue-tsc 3.
- Dependabot #18 (13 updates) replaced #16 and fails the same MediaPipe pin test; `post-1.10.0` has
  all of it (mqtt 5.17 rather than 5.16.1). Close it when `post-1.10.0` ships.
- **For the maintainer:** ship `post-1.10.0` as **1.10.1** (the editor and reconnect fixes are
  user-facing); Apple's agreement + re-run of the v1.10.0 release; MediaPipe WASM self-hosting
  (#6); drop `pixi.js` and its two dead files or keep them (#15); the earlier list (presets/scenes
  for subflow parameters, subflow agent tools, K1/kiosk, G1 on Windows/Linux GPUs).
- Scratch: production previews on :5198 (this branch) and :5199 (1.13) were separate origins; my
  scratch flows and connections there are deleted. A "zz worker check" flow on :5198 predates this
  session; left alone.

## 2026-12-02, evening: 1.10.0 audited; dependencies, Pinia 4, @lucide/vue (`post-1.10.0`, local)

Maintainer: "audit and then continue". Findings and checks in `AUDIT_2026-12-02_1.10.0.md`.
- **No desktop release since v1.5.0:** Create Release needs all four builds and macOS notarization
  fails (Apple's agreement). The fix is the maintainer's: accept it, then "Re-run failed jobs" on the
  v1.10.0 release run (46998655958). Workflow left as it is (a release without macOS files would
  become "latest" and break the README's macOS links).
- Checked, nothing to fix: the Vite 8 build emits the same workers/worklets/WASM as Vite 5; the
  packaged macOS app (unsigned, scratch `--user-data-dir`) boots clean and runs GPU Particles at
  1,000,000 / 59–60 fps.
- On `post-1.10.0` (from main, unpushed): e99eda2 dates fixed (the log had run two days ahead);
  e0ae91b Dependabot #16's set with the MediaPipe WASM pin moved to 0.10.35 (no telemetry in it),
  Monaco 0.58 (shipped advisories 2 → 0), `onnxruntime-common` 1.31.1, `npm audit fix`; c20ad0b
  Pinia 4; 1d0b54b `@lucide/vue` (GitHub's mark kept as `utils/githubIcon.ts`, Lucide 1.0 dropped
  brand icons); November's entries moved to `archive/HANDOFF_2026-11.md`. Gates green after each;
  production build checked in Chrome (Segment Anything, Monaco, MediaPipe, icons, no console errors).
- Dependabot #16 can be closed once `post-1.10.0` ships (same updates).
- **For the maintainer:** Apple's agreement + re-run; MediaPipe WASM self-hosted (~18 MB) or kept on
  jsdelivr without a hash (audit #6); the earlier list (presets/scenes for subflow parameters, subflow
  agent tools, K1/kiosk, G1 on Windows/Linux GPUs).
- Next maintenance steps, one per release: vue-router 5, TypeScript 6/7 with vue-tsc 3.

## 2026-12-02, 16:53: 1.10.0 shipped

Maintainer: "check if its good, ship everything into main".
- **One release, 1.10.0** (decision 16's precedent): what was planned as 1.10, 1.11, 1.12, the Vite 8
  toolchain and 1.13 (G1), in that order on `release-1.10.0` (pushed). Checked first: gates on Vite 8
  (441 files, 4,612 tests; a full run under load flaked 4 timing tests, all green alone and on a clean
  rerun), `build:web`, and the production build in Chrome (`vite preview`): no console errors, a
  30-node template plays, the AI worker segments an image.
- PR #17 green (CI, all five Electron builds, Netlify preview on Node 24), squash-merged as 1341ace
  "Release 1.10.0 (#17)" (tree identical), annotated tag `v1.10.0` pushed (release workflow running;
  macOS notarization still needs Apple's agreement). latch.design served it within minutes: "All
  Categories (394)", no console errors on a fresh load (read-only).
- Local branches `release-1.10`…`release-1.13`, `toolchain-vite8*`, `spike-g1` are all in main now
  (or superseded); kept, not deleted. Main checkout still on `release-1.12` (the dev server on :5173
  runs Vite 5 there): `git switch main && git pull && npm ci` when convenient.
- **Open (the maintainer's):** presets/scenes for subflow parameters; subflow agent tools; K1/kiosk;
  G1 on Windows/Linux GPUs and the packaged app; Apple's developer agreement; Dependabot #16.

## 2026-12-02, 14:48: "do whatever you think is best": 7.4, fixes, G1 into 1.13, Vite 8 rebased

Decisions taken under the maintainer's delegation are roadmap §6 rows 23–27; nothing pushed, merged
or tagged; no security widening (TSL not taken; no auto-connect).
- **7.4 done without FastSAM** (989ac40): **Segment Everything** on SlimSAM (Apache-2.0, Segment
  Anything's model): grid prompts on one embedding, SAM's scores, NMS, label map + whole-mask bitsets,
  list shaped like detections. Real model in Chrome: 4 shapes + background found, ~4 s fresh / 1.6 s
  settings-only on an M1 (WebGPU). Also fixed: two Segment nodes shared one cached embedding.
- **Connection edits apply live** (83c8dbd) for MQTT/WebSocket/OSC/HTTP/CLASP; BLE family not.
- **R7** Store values deleted with their flow (f865908); **R5** PNG zips streamed (c8d7c65).
- **Third cold review** of all that: 7 findings, 6 fixed (cd0cea7), 1 kept (table in the 1.12 audit).
  392 nodes; gates OK (439 files, 4,596 tests); `vite build` OK.
- **`release-1.13`** (local, rebased on 1.12): G1 GPU Particles + Points 3D from the spike, WGSL only,
  394 nodes; gates OK. Not yet cold-reviewed; Windows/Linux GPUs and the packaged app unchecked.
- **`toolchain-vite8-1.12`** (local): the Vite 8 / vitest 5 / happy-dom 21 commit on 1.12, plus three
  newer tests fitted to it (a mock class must be a function for `new`; no `window.confirm` in
  happy-dom 21; a busy check needs a pending promise). Gates OK, `vite build` OK (6.5 s vs 57 s).
  Old `toolchain-vite8` and `spike-g1` left as they were.
- Worktrees in the session scratchpad: `wt-113` (release-1.13), `wt-tool12` (toolchain-vite8-1.12),
  and an older `wt-tool` (toolchain-vite8); `git worktree prune` after the scratchpad is cleared.
- **Waiting on the maintainer:** the word to ship 1.10 → 1.11 → 1.12 (then the toolchain, then 1.13);
  presets/scenes for subflow parameters (import guard); subflow agent tools; K1 with the kiosk
  decision; G1 on Windows/Linux and in the packaged app; anything in §6 23–27 to overturn.
- **1.13 cold review done** (on `release-1.13`, `AUDIT_2026-12-02_1.13.md`): 6 findings, all fixed
  (Points 3D GL-buffer leak on count changes, lost-device rebuild loop for a hanging custom kernel,
  error scopes, version repeats); checked in Chrome from the worktree (200k–500k particles, 60 fps).
- **Nothing autonomous left.** Everything above waits on the maintainer.

## 2026-12-02, 14:30: follow-up audit of the review fixes

- Own audit of the second review's fixes and the filter/subflow previews. **Fix 6 was incomplete**
  (an emptied number field stored `undefined`, which the engine passed over the control's default;
  the field also refilled mid-typing). Fixed: `ExecutionEngine` skips unset values; `ControlRenderer`
  unsets on blur only and shows what applies. Filter curve clamps Q like the executor. Details in
  `AUDIT_2026-12-02_1.12.md` ("Follow-up audit"). Gates OK (4,567 tests); checked in the app.
- Nothing autonomous left; the maintainer's list below is unchanged. No continuation scheduled.

## 2026-12-02, 05:14: second 1.12 review, fixed; nothing autonomous left

- One cold reviewer over `5ee1f4e..release-1.12`; 8 findings, all verified; 7 fixed with tests, Gain's
  binding range kept and noted (table in `AUDIT_2026-12-02_1.12.md`, "Second cold review"). Notable
  behaviour change: an emptied number field now goes back to the control's default (it set 0).
- **1.12 is reviewed twice and green: it waits on the maintainer's word**, like everything else left:
  7.4 FastSAM (AGPL); shipping 1.10 → 1.11 → 1.12; G1 (ship? release? WGSL-only or TSL?); other
  protocols' `reconfigure` + auto-connecting never-connected connections; presets/scenes for subflow
  parameters (import guard); subflow agent tools; `toolchain-vite8` order; K1 with the kiosk decision.
- No continuation scheduled: there's nothing left to do without one of those answers.

## 2026-12-02, 04:52: WebMCP phase 4; the maintainer's list

- **2785c63.** `AgentToolRegistry.execute` fingerprints the open flow's nodes (data + position)
  before/after each successful editing call: changed/new ids → `agent.markTouched` (BaseNode
  `.agent-touched` glow, 4 s, reduced-motion aware; memory only) and the audit entry's
  `nodeIds`/`flowId` → **Show** in the robot menu (`ui.requestFocusNode`). Undo depth 100 in Ask/Edit,
  20 otherwise (`HISTORY_STEPS`; a mode restored from sessionStorage keeps 20 until changed). User docs:
  "Seeing what an agent did" in `docs/AGENT_ACCESS.md`. No tool or permission changed; agent access
  stayed off in the browser (glow checked via the store).
- Not done, recorded in `WEBMCP_PLAN.md`: the toolchange-aware tool set (spec event unsettled), subflow
  tools (new editing tools: ask the maintainer).
- **Waiting on the maintainer (all of it):** 7.4 FastSAM (AGPL); ship 1.12 (and 1.10/1.11 under it);
  G1 (ship? which release? WGSL only or TSL?); other protocols' `reconfigure` and auto-connecting
  never-connected connections; presets/scenes for subflow parameters (import guard); subflow agent
  tools; `toolchain-vite8` order; K1 with the kiosk decision.
- **Next (autonomous):** one cold reviewer over `5ee1f4e..release-1.12` (what 1.12 gained since its
  review), fix what's real, then stop and report.

## 2026-12-02, 04:43: subflow instance parameters

- **0e887fd, spec phase 6.** Each Number/String/Boolean input port is a `_dynamicControls` entry on
  every Subflow/Replicator node (id = port id; `subflowParamControls` in `stores/flows.ts`, default =
  the subflow's Default). `expandGraph` gives each Subflow Input copy `_instanceValue`; the executor
  takes wire → instance value → Default. Unset changes nothing for old flows (no migration). Default
  is in `subflowPortsSignature` now. `subflowDefault` → `utils/subflowDefault.ts` (leaf; the store
  imports it).
- BaseNode: **a control with a same-id input port hides while that port is wired** (all nodes; June
  audit P2). PropertiesPanel shows `_dynamicControls` (Shader uniforms too).
- Verified in the app: two instances → 11 / 42; live edit → 100; wired Constant wins (8) and hides it.
- **For the maintainer:** presets and scenes don't capture these: `presetValues`/`safeSceneRow`
  (the R1 import guard) only know a type's static controls; widening them to node-declared controls
  is a security call.
- **Next:** WebMCP phase 4 (`plans/WEBMCP_PLAN.md`): highlight agent changes, flow-dependent tools.

## 2026-12-02, 04:27: subflows in the palette; filter curves

- Subflow **navigation (spec phase 3) had already shipped in 1.9.0** (`SubflowBreadcrumb.vue`, Back,
  Esc, double-click, Ctrl+E); the roadmap table was stale (fixed).
- **cb2b1a7, phase 4 reuse + previews:** the palette's Subflows section lists your subflows with a
  `FlowPreview` thumbnail and port count; drag or tap gives a Subflow node already running it (the ui
  store's add/drop queue now carries starting `data`). The open subflow and its parents aren't offered.
  `SubflowPreview.vue` (a `NODE_PREVIEWS` entry) puts the thumbnail on Subflow and Replicator nodes.
- **Filter / SVF Filter response curves:** `utils/biquadResponse.ts` (Web Audio biquad formulas, Q in
  dB for LP/HP), equal to Chrome's `getFrequencyResponse` to 0.0001 dB; `FilterResponsePreview.vue`.
  June's Phase 5 list is closed.
- Scratch-flow check pattern that works: build via stores, the real Play button, delete with
  `usePersistence().deleteFlow`. Edits to `src` trigger a Vite reload that kills an in-flight
  `javascript_tool` call ("Promise was collected"): reload first, then build.
- **Next:** subflow phase 6, instance parameters (`SUBFLOW_REBUILD_SPEC`; read it first).

## 2026-12-02, 04:16: June's Phase 5 leftovers, D5

- **45dc2f7.** Checked each against the code first: Ramp *is* the phasor (tagged `phasor~`), Edge and
  Feedback exist, Blur's Passes is honoured, audio nodes already had wet/feedback/Q/ratio inputs,
  Duck is the sidechain. Done here: **Material 3D Color/Emissive/Emissive Intensity and all four
  lights' Color as inputs** (`wiredColorHex` in `registry/3d/shared.ts`: [r,g,b] 0–1 or 0–255,
  {r,g,b}, hex); **LFO Phase output**; the dead `lfoExecutor` in `executors/input.ts` removed (the
  tests now run the real one); **Gain labelled ×** with a 0–4 slider (left linear on purpose:
  envelopes/tremolo need it; no saved-meaning change, no migration).
- **D5 closed:** `setParam` already diffed; TTS's Kokoro volume (every frame), Mixer master and Video
  Player's routed volume (read-back compares) now use it. `tests/unit/registry/audio-param-writes.test.ts`
  fails on any node assigning a Tone param `.value` directly.
- Left of June's list: a response curve on Filter / SVF Filter (Parametric EQ has one: `EQEditor.vue`).
- Roadmap §3 #11 (label rename undo) was already fixed. **Next:** subflow phase 3 (navigation /
  breadcrumbs, previews) per `SUBFLOW_REBUILD_SPEC`.

## 2026-12-02, 04:01: G1 spike

- **faa81c8** (release-1.12): `plans/G1_BUFFERS_GPU_COMPUTE_2026-12.md`, written from measurements in
  Chrome (M1): compute + readback into WebGL is 2.5 ms/frame at 100k synchronously; a WebGPU canvas
  copies into a WebGL texture in 0.01 ms at 1080p, so **the texture-bridge blocker is crossable**.
  Decision: Route A (compute on WebGPU, draw in the WebGL scene) first; Route B (all-WebGPU layer) later.
- **2dc555e on local branch `spike-g1`** (off release-1.12, not merged): `buffer` port type, GPU
  Particles, Points 3D, `services/gpu/compute.ts`. **1M particles at 60 fps** in the real app via
  double-buffered readback. Spike result and the maintainer's calls (ship? which release? chains;
  TSL = code-running; other GPUs/Electron) at the end of the G1 note.
- Agent access was off in the tab; flows were built through the stores instead (not switched on).
- Scratch flows: `flowsStore.deleteFlow` doesn't remove the saved copy; use
  `usePersistence().deleteFlow(id)`.

## 2026-12-02, 03:26: 7.9 finished; the 1.12 cold review

- **d63b3cf**: Caption Image and Vision-Language-Action have an Engine (On this device, default; Your
  endpoint) + Endpoint connection; the picture goes through the AI Endpoint handle's `ask`.
  `runModelInference`/`imageForInference` take `remote` (skip local-model checks, same result/done/
  error contract, one request in flight). `ModelRequirement.when` → the derived Model select's `when`.
  Verified in Chrome through the real broker against the local stand-in (key only in the auth header).
  Phase 7 is done except 7.4 (FastSAM, AGPL: the maintainer's call).
- **Cold review of `release-1.11..release-1.12` done, fixed in 5ee1f4e** (table in
  `AUDIT_2026-12-02_1.12.md`). Biggest: E1's Received pulsed on consecutive frames, so trigger
  inputs counted a burst once; now a low frame follows every pulse (Every message = one every other
  frame). Edited AI Endpoints apply without reload (`reconfigure`). Endpoint/stems/MIDI requests
  stop on Stop. Key handling, CSP, pins: fine.
- **For the maintainer:** (a) 7.4 FastSAM (AGPL); (b) other protocols' adapters still keep their
  first config until reload (MQTT broker URL…), and nodes don't connect a never-connected
  connection: both pre-existing, both change behaviour for every protocol; (c) **1.12 is ready for
  Prepare on your word** (stacked on local 1.10 + 1.11; `toolchain-vite8` still waits on the order).
- **Next (autonomous):** G1 spike, buffers and GPU compute (roadmap "From the comparison review"):
  a design note first in `docs/agents/plans/`, then a prototype on a local `spike-g1` branch off
  release-1.12.

## 2026-12-02, 03:04: 7.2 Split Stems, 7.3 Audio to MIDI

- **d911e16 + 0e9a640, 7.2 `stem-split` "Split Stems"** (391 nodes now): htdemucs via `@hackbuild/stems`
  0.1.7 in `ai.worker.ts` (`handleStems`, generative lane), pinned + SHA-256 through the weight store
  (fast 166 MB fp16 / best 316 MB). **The session must be built with `graphOptimizationLevel:
  'disabled'`**: at basic/all it dies with std::bad_alloc (Chrome and Node alike). WebGPU first, WASM
  fallback. Node outputs four stable `Tone.Gain`s fed by per-stem players (rewire-safe), Speed (×
  real time). Chrome: ~6 s per 7.8 s segment once cached; stems sum back to the mix (err 0.001).
  Unchecked: StemSplitio's export terms (weights MIT); a full-length song's memory on a small laptop.
- **0e9a640, 7.3 `audio-to-midi`**: Basic Pitch from **Spotify's own ONNX export** (nmp.onnx, 230 KB,
  Apache-2.0, pinned to basic-pitch fa5997a + SHA-256) on the worker's ort, *not* bundled tfjs as the
  parity plan said (same model, no second runtime). Output names per Basic Pitch's inference.py (:1
  notes, :2 onsets). `@hackbuild/notes` 0.1.6 decodes/refines, drums + tempo on audio-dsp's wasm
  (`?url`, own asset). Tempo = `estimateTempo` first (grid-fit drifted to 122 on a 120 test). Gives
  notes/drums arrays + a .mid added to files (id on **File**) and/or downloaded. **MIDI File Player
  gained a File input** (wins over its controls). Chrome: test melody → exact notes, 120 BPM. The drum
  finder fires on every attack of non-drum audio (153 hits in Glass Cloud), so Listen for defaults to
  Notes; worth raising with hackbuild (a sensitivity/gate option on `drumNotes`).
- **Build trap:** `ai.worker.ts` builds as one IIFE: no dynamic `import()` in it (Rollup refuses to
  code-split). Gates don't run `vite build`; run it after worker changes.
- **Next:** 7.9's remainder: the AI Endpoint for **Image Captioning / Vision-Language** (only LLM's
  Image input uses it so far); then the single cold review of 1.12. **7.4 FastSAM waits on the
  maintainer** (AGPL upstream).

## 2026-12-02, 02:47: 7.9 LLM engines

- **fc99eb9 7.9**: LLM and LLM → JSON have an Engine: This GPU (WebLLM), Chrome's built-in (Prompt API,
  `@hackbuild/chat/prompt-api`), Your endpoint, a new **AI Endpoint** connection type
  (`adapters/AiEndpointAdapter.ts`, `protocols/ai-endpoint`): OpenAI-style (Ollama, llama-server, LM
  Studio, vLLM) or Anthropic. Key = the connection's password field, same storage and redaction as
  MQTT's password (that's the plan's "browser storage, never in flows"); handle exposes stream/ask
  only; errors scrubbed of the key. LLM's **Image** input → the endpoint's vision model (Janus-Pro 7B
  on llama-server, gemma4:e4b, qwen3.5:9b). Runs in `services/ai/chatRuns.ts`; engine plumbing in
  `engine/executors/chatEngines.ts`. LLM nodes no longer `requires: ['webgpu']`. Verified in Chrome
  against a local OpenAI-style stand-in (stream, image_url, json_schema, auth header); no real Ollama
  on this machine. **Deferred:** wllama (GGUF in the tab), Anthropic images.
- Note for Ollama users: start it with `OLLAMA_ORIGINS` set to LATCH's origin (CORS), as the
  connection's URL field says.
- **Next, 7.2 stems**: `@hackbuild/stems` 0.1.7 = htdemucs ONNX (StemSplitio/htdemucs-onnx pinned,
  fp16 166 MB, MIT; the export's own terms unchecked), onnxruntime-web → fits ai.worker (ort is there);
  a node taking an audio file, giving four stems as audio. **7.3 audio to MIDI**: `@hackbuild/notes`
  0.1.6 = Basic Pitch (Apache-2.0) on **tfjs 3.21**, which LATCH doesn't have: add tfjs (lazy chunk)
  or look for Basic Pitch's ONNX export (nmp.onnx) on ort. Neither run in a browser by hackbuild.
  7.4 FastSAM: ask the maintainer (AGPL upstream).

## 2026-12-02, 02:11: hackbuild's new releases; E1 and P1 done

- **f2d5899**: the maintainer had another agent add Janus-Pro, Gemma 4 and Qwen 3.5 to hackbuild
  (vision/imagegen 0.3.0, models 0.2.5; real runs on an Apple M1 in browser-ai's CHANGELOG). LATCH
  follows those records: Qwen 3.5 0.8B on WebLLM is **q4f32** (q4f16 answered nonsense, measured);
  Qwen 3.5 vision is the **-ONNX-OPT** export, GPU only, pictures capped at **768 px** (tokens by
  area); Qwen 3.5 2B and **Janus-Pro 1B read pictures** too (Captioning, Vision-Language; janus branch
  in ai.worker); Janus drawing has one rung (needs shader-f16) and a **Progress** output. Janus-Pro 7B,
  Gemma 4 E4B, Qwen 3.5 9B via your own endpoint went into plan 7.9. Updated chat/structured 0.1.4
  (web-llm override removed), listen 0.1.8, speak 0.1.7, avatar 0.1.9, rig 0.1.5, retarget 0.3.2,
  presence 0.1.6, lipsync 0.1.8 (its bellows override removed), models 0.2.5. Chrome: robot still
  dances through Motion → Alive.
- **722d8b7 E1**: `engine/inbox.ts`; MQTT, WebSocket, OSC, Serial (every line, unfinished tail kept),
  CLASP Subscribe get Received / Messages / Dropped + Deliver (Latest | Every message). Burst tests.
- **ce9df5b P1**: Debug → Performance (`services/perf/nodeCosts.ts`, `PerformanceSection.vue`), On
  nodes badge in BaseNode (`ui.showNodeTimings`, > 0.5 ms).
- Next: 7.9 (chat backends + own endpoints: security-relevant, per plan: key in browser storage,
  never in flows), 7.2 stems, 7.3 audio to MIDI, 7.4 segment everything (note: hackbuild's FastSAM is
  AGPL upstream, commercial false: needs the maintainer's call before shipping it).

## 2026-12-02, 01:12: U1 node UI pass and U2 Workstation done

- **95ae4ec U1**: every node since 1.9 looked at in Chrome, collapsed and expanded, at 100 % beside
  older nodes. **Collapsed nodes kept an empty box** as tall as their ports (BaseNode's port-count
  min-height applied when collapsed): fixed for every node. **Run buttons** on the face via
  `engine/nodePresses.ts` (`press()` from an action; `ctx.trig` counts a press as a firing; nodes with
  their own edge detection OR in `takePress`): LLM, LLM → JSON, Text to Image, Text to Speech, Motion,
  Timeline. NodeView: row-level `surfaces` (setup rows panel-only) and the **expose button** on the
  panel (ui nodes had lost it). Asset widgets fall back to the control's `samples`. Speech to Text
  `when`-gates its mode settings; Timeline shows every track (`ui` rows). Checklist in
  `docs/agents/NODE_UI_CHECKLIST.md`; NODE_SPEC updated (button renders now).
- **91a4b44 U2**: Workstation face is one line per track (instrument + settings under ▸); Properties
  strips fold (Show all details); New seed + Export WAV buttons; "auto" hits, 0.00 levels.
- Next: E1 (every message counts), P1 (performance view), then 7.4, 7.2, 7.3, 7.9.

## 2026-12-02, 00:59: self-audit of 1.12, the comparison review

- **a225871** fixes the self-audit (`AUDIT_2026-12-02_1.12.md`): Kokoro now plays into the **master
  bus** (it had bypassed the recorders' tap; verified in Chrome with `speak`'s stub engine), Rate/voice
  change in place, Voice mode hears before a speech model loads, and a test keeps the web-llm
  override equal to its dependency (EOVERRIDE otherwise).
- The maintainer passed on a ChatGPT comparison with Pd/Max/TD/Node-RED. Checked in
  `strategy/COMPARISON_REVIEW_2026-12-02.md`: mostly accurate; confirmed that MQTT/WebSocket/OSC keep
  only the last message with no per-message pulse, and that per-node timings are measured but not
  shown. New plan items **E1** (every message counts), **P1** (performance view), **G1** (buffers +
  GPU compute spike), **K1** (unattended runs, with kiosk). Order: U1, U2, E1, P1, Phase 7's rest.
- Gotcha: importing `tone` from the console via `/@id/tone` loads a second copy; nodes from the two
  can't connect ("A value with the given key could not be found"). Take the context from LATCH's own
  nodes (`audioManager.getMasterOutput().context.rawContext`).

## 2026-12-02, 00:29: S1 sample library and M1 new models done

- **d682dbb S1**: `services/assets/samples.ts` catalog (`sample:` ids) over `public/samples`; asset
  pickers take `props.samples` (avatar/model/motion/audio/midi) and list fitting samples under the
  library; picking keeps one in the library (`assetsStore.addSample`); `getAssetUrl` falls back to
  the site for an unkept sample, so shared flows work. Asset Browser has a Samples section. 3D Model
  (gltf-loader) gained a `file` picker. The robot is ARBOR's placeholder (Quaternius UAL mannequin,
  CC0), rebuilt by `scripts/make-robot-sample.mjs "~/Downloads/arbor (3).html"`; moheeb.glb and
  dog.glb copied from dog-simulator/app/assets. Chrome: the robot dances (Motion, its own clips)
  beside the dog.
- **becb0da M1**: Gemma 4 E2B + Qwen 3.5 0.8B–9B in the WebLLM catalog (LLM, LLM → JSON); Qwen 3.5
  0.8B and Gemma 4 E2B in Image Captioning / Vision-Language (`IMAGE_TEXT_RE` in ai.worker); Janus-Pro
  1B in a **new Text to Image node** (7.1; `generateImage` in the generative lane). 389 nodes.
  **None of the new models run yet** (2–6 GB downloads): worth one real run each, Qwen 3.5 0.8B
  vision (650 MB) first, then Janus.
- Next: U1 (node UI/UX pass, new nodes first) and U2 (Workstation node + Properties panel).

## 2026-12-01, 23:37: 7.5 voices; S1, U1, U2 added to the plan

- **42dcad6** Speech to Text: Voice mode (`@hackbuild/listen` VAD machine on Silero VAD v5 in the AI
  worker, sharing YOLO's onnxruntime run queue; or the level), Talking input / Barge In / Speech
  Start, Moonshine Tiny and Base. `AudioBufferService.takeTap()` is a seamless 16 kHz stream (a test
  caught a sample slipping at read seams). Chrome: real Silero ran (silence and a −17 dB music loop:
  no speech; a bellows-voice sentence: found within its span). Moonshine not run in a browser.
- **75c622a** Text to Speech: Kokoro engine, opt in (maintainer's call: CDN, never bundled;
  memory `kokoro-optin-decision`). kokoro-js 1.2.1 web build fetched in its own worker, SHA-256
  checked, run from blob:; agreement per browser, keyed to the pin, behind a confirm with the notice.
  Plays through Tone's master (recordable), Level and Status outputs. Electron CSP: + the pinned
  transformers 3.5.1 dist path. Not run against the real model (agreeing is the maintainer's step).
- Maintainer added **S1** (sample library: his likeness, the dog, the pink/black robot, all loaded
  only when picked), **U1** (node UI/UX pass, new nodes first, esp. uncollapsed) and **U2**
  (Workstation node + Properties panel) to 1.12; ROADMAP has them. Robot candidate needs his
  confirmation (`mf robot` VRM, licence "Other").
- Library is 57 flows now (the maintainer added some).

## 2026-12-01, 21:31: 1.12 started, LLM → JSON

New local branch `release-1.12` on `release-1.11`. **7.6 LLM → JSON** (40da884): one JSON object from a
local WebGPU model, shaped by an example object or a JSON Schema; WebLLM's grammar (`response_format`
with the schema, sanitized by `@hackbuild/structured`) and a fallback to asking in words when the
runtime refuses it (now in `WebLLMService`, any caller can pass `schema`). Valid/Error check the reply
(`llm-json/shape.ts`); JSON holds only whole objects. Deps: `@hackbuild/chat` and `structured` 0.1.3,
with an `overrides` entry pinning `@mlc-ai/web-llm` to `^0.2.89` (chat pins 0.2.84 as a peer; npm
can't resolve a `$` reference to a scoped package, hence the explicit range). Tests drive a real
WebLLMService over a scripted engine; 6 mutants caught. Chrome: node renders, broken shape and empty
prompt reported; **not run against a real model** (none cached; ~1 GB download) — worth one run
with Llama 3.2 1B to see XGrammar take a schema. Gates: 406 files, 4440 tests. Next: 7.5 voices.

## 2026-12-01, 20:43: cold review of 1.11 done, all findings fixed

Table in `AUDIT_2026-12-02_1.11.md` (cold review). Two serious: **VRM 0.x avatars faced the wrong way
for every character node** (2a7340a; VRoid Hub's 0.x models) and **Body → Avatar's smoothing
multiplied later additions** (f177299). Also dd54918 (unwire/arm-switch release, Alive's stance on a
turned avatar, Motion's Play-on-start, upload types, parsed-scene free) and 1b26173 (avatars applied
before Render 3D draws: a frame less latency). Gates: 404 files, 4427 tests. Chrome: a 0.x Boxy
(served for the check only) waves its right arm. 387 nodes. Next: Prepare 1.10 on the maintainer's
word, then 1.11 (CHANGELOG split, toolchain lock); the maintainer's camera checks.

## 2026-12-01, 20:24: LUT FX; cold review of 1.11 running

- 0ca9977 **LUT FX** (`image-fx-lut`, `services/visual/lut.ts`, `fx/lut.ts`): `.cube` (library/URL) or
  built-in looks made in code; N² × N RGBA texture, trilinear in the shader, bound as iChannel1 like
  Feedback; per-node texture freed on Stop/delete/new table; 1D and > 65 refused. Tests: parser,
  layout via a CPU copy of the lookup; Chrome: colour bars grey / unchanged / teal-orange. 387 nodes.
  Closes the last item of the November parity list (`PARITY_CHECK_2026-12-02.md`).
- A single cold reviewer is reading `release-1.10..release-1.11` (Characters); findings and fixes go
  in `AUDIT_2026-12-02_1.11.md`.

## 2026-12-01, 20:17: 6.7 spike and Body → Avatar (`release-1.11`, local)

Maintainer: "ultrathink continue". Spike in `plans/POSE_SOLVER_SPIKE_2026-12-02.md`: round trip
(posed test skeleton → MediaPipe world landmarks → solve → compare). Ours: limbs and head exact
(0.00°), hips/chest 5.5°/3.5° (4-point torso ambiguity), mean < 6° at 1 cm noise. kalidokit 1.1.5
(installed in the scratchpad only, bundled build): best of 8 mappings 50° mean limb error, 34.5° hips;
no Node ESM import; last published 2022-05. **Decision: our own solver.**
- 65eee48 **Body → Avatar** (`avatar-pose`, `solve.ts`): hips/chest
  frames from hip and shoulder lines, head from ears and nose, limbs aimed along landmark segments in
  the parent's current frame; MediaPipe world (y down, z away) → avatar space by a 180° turn about X;
  Mirror swaps sides and reflects. Visibility gate, smoothing, eases to rest when lost, restores on
  removal. Mirror Me now: Pose → Body → Avatar (head off) → Alive (arms/blink/look off) → Face → Avatar.
  Helpers `tests/helpers/poseLandmarks.ts`; skeleton helper has legs, toes, middle-finger bases.
- Chrome: loads at 61 fps, no errors, Boxy untouched with no camera. **The live axes and Mirror Me
  are the maintainer's to try (camera).** 386 nodes.
- Left in Phase 6: wardrobe UI, MMD, VMD/VRMA face tracks. Next: Speech Actions (needs the word-timing
  choice) or the cold review of 1.11 (everything in Characters is built).

## 2026-12-01, 19:50: 6.6 Motion (`release-1.11`, local)

Maintainer: "ultrathink continue". f97c7e2 **Motion** (`avatar-motion`, `@hackbuild/retarget` 0.3.1):
BVH/VMD/VRMA/FBX/GLB from library or URL, or the avatar's own clips (handles now carry `source`; the
file is reloaded raw). Everything becomes `HumanoidMotion` (local rotations in the normalized space,
identity rest; confirmed in retarget's types), written straight onto `avatar.bones` (now the same
for every rig), hip travel optional (`Travel`, off by default), `restForRetarget` for odd rests.
Clip/Speed/Loop/Done/Stop-holds, crossfade from any showing pose, a clip change is a new start
(Play on start plays it). Clip Player refuses avatars (their normalized copy undid the mixer).
`public/samples/wave.bvh` (CC0, `scripts/make-motion-demo.mjs`), Boxy builder `clips: true`
(Raise, Hands down on the rolled rig). Tests on the real library, mutation-checked; Chrome via the
Examples panel (new **Boxy Waves**): elbow 0.26 m over the shoulder, hand sweeping, 60 fps; flow
deleted. 385 nodes. The maintainer had opened "Map a Surface" and another empty "Untitled Flow"
(53 flows): theirs, untouched.
- Not yet: VMD/VRMA face tracks onto expressions; a VMD/VRMA/FBX file test (BVH and GLB tested).
- Next: Speech Actions (`@hackbuild/act`), then 6.7's spike.

## 2026-12-01, 19:33: parity check and new hackbuild packages

`plans/PARITY_CHECK_2026-12-02.md`: the parity plan's November gap list is closed except physics
(5.11), splats (5.10), depth mesh (5.9), WebXR (5.12) and a LUT node; per tool, what's left is
platform (Node-RED: server I/O, ecosystem, headless; Max: multichannel, externals; TouchDesigner:
geometry pipeline, physics, native video I/O). Eleven new `@hackbuild` packages placed; top picks
`act` (speech-timed gestures) and `live2d` (needs the maintainer's licence call). Order proposed:
6.6 → speech actions → 6.7 spike → Live2D → Phase 7.

## 2026-12-01, 19:24: hackbuild libraries updated

Maintainer: "check hackbuild libraries for latest versions". d661cd6: avatar 0.1.7 → 0.1.8, lipsync
0.1.5 → 0.1.6 (both only re-pin rig), rig 0.1.3 → 0.1.4 (VRM 1.0 finger names mapped on non-VRM
rigs), models 0.2.3 → 0.2.4 (sdxl-turbo and sd-1.5 pinned with SHA-256), weights 0.1.3 → 0.1.4 (file
split, same exports). Already current: ai-env 0.1.2, cameras 0.1.3, ik 0.1.4, media 0.1.2, presence
0.1.4, organic 0.1.3. Gates green (400 files, 4392 tests, incl. the real-library avatar tests). lipsync
still pins bellowsjs 0.5.0 exactly (overrides stay; the upstream fix is a `^`). For 6.6: retarget is
at **0.3.1** (adds `restFromPose`/`restForRetarget` for files that rest in no standing pose).

## 2026-12-01, 19:02: second audit of the characters work

Maintainer: "ultrathink audit, update handoff, continue". 3b63253: Face → Avatar owns the face while
tracking (relaxed and blink held at 0) and lets its channels go once the face is lost; Lip Sync lets
go of the mouth between words; Avatar's Clip Player tip narrowed (VRM and cm-scale FBX clips need 6.6).
Table in `AUDIT_2026-12-02_1.11.md` (second pass). Also checked: three-vrm's look-at stays idle
without a target; the characters pass under the Vite 8 toolchain (run in the worktree, then reset).
- The "Untitled Flow" was created at 18:12 local; no browser action of these sessions falls between
  17:21 and 18:18, so it is most likely the maintainer's. Left alone.
- When 1.10 ships: release-1.11's CHANGELOG "Unreleased" also holds the 1.10 lines (move the 1.11
  ones under a new Unreleased after the rebase), and its package-lock needs regenerating on top of
  the Vite 8 lock (toolchain-vite8), in a worktree.
- 2483c3c **GLB and FBX avatars get the normalized skeleton** (`unifyRig` → `toVrm`): every character
  node turns bones in the body's frame, which a Mixamo/Blender rig's own bones aren't in (along the
  limbs, rolled), so a nod tilted the head. The avatar's object is now the group holding model and
  normalized skeleton; expressions come from the morph names via a VRM expression manager (a full
  smile blends blinks away, by toVrm's design). `scripts/avatar-glb.mjs` builds Boxy as bytes: the
  shipped VRM (identical) or a Mixamo-style rig (bones along limbs, spine roll, cm under a 0.01
  Armature); `avatar/rigs.test.ts` proves the bug on raw bones and the fix. **Clips on avatars now
  wait for 6.6 on every format** (the normalized copy overwrites raw clip bones, as on VRM before).
- b3c11a0: the Mixamo test rig's inverse binds were scaled 1/100 instead of 100 (skin collapsed on
  the GPU, bones fine; caught by loading it in the editor); a rigid-bind test guards it. Chrome,
  served for the check only: draws like the VRM, Alive's arms-down reaches the Mixamo bones, 60 fps.
- Next: 6.6, now that every avatar has the same normalized skeleton: play `HumanoidMotion` onto it
  (BVH/VMD/VRMA through `@hackbuild/retarget`; an avatar's own GLB/FBX clips through
  `sampleAnimationClip` → `RetargetRig.toHumanoid`), likely by letting Clip Player recognise an
  avatar. Then 6.7's pose-solver spike, then the cold review of 1.11.

## 2026-12-01, 18:17: audit of the characters work (`release-1.11`, local)

Maintainer: "ultrathink audit and continue". Findings and fixes in `AUDIT_2026-12-02_1.11.md`;
17d122e: two adders on one bone piled up (now one shared record per bone, first adder per frame
takes last frame's additions off), Lip Sync stuck silent on voices without mouth readouts, the
upload dialog refused model/MIDI/SoundFont files, Avatar wording. Live re-check: chest steady, hand
on the point.
- Outside the branch: v1.9.0's release run failed only on macOS notarization (Apple agreement;
  Create Release skipped, as before). Dependabot PR #16 (14 minor/patch bumps) fails one test:
  `@mediapipe/tasks-*` 0.10.35 vs the WASM CDN pin 0.10.32 (the pin needs the same bump). It also
  moves onnxruntime-common 1.24 → 1.31 and monaco 0.55 → 0.58: worth a look before merging.
- An empty "Untitled Flow" (created 2026-12-02 01:12 UTC) appeared in the dev library; not made by
  these checks as far as can be told, so left alone (51 flows now).
- b6207a5 **Face → Avatar** (6.2): ARKit blendshapes → VRM presets solved jointly (`FaceSolver`:
  bounded least squares over `@hackbuild/rig`'s `ARKIT_COMPOSITES`, warm-started; one by one an open
  jaw lit every vowel), `relaxed` not tracked (a smaller happy; closes VRoid eyes), Perfect Sync
  passes ARKit names through; head rotation (Face Mesh degrees) over neck/head 0.4/0.6 via
  PoseLayer; Mirror (swaps L/R names and turn direction), Flip up/down, Smoothing; a lost face eases
  back. `@hackbuild/rig` now a direct dependency. **The camera path is unchecked here** (permission
  prompt): Mirror/Flip exist because the signs couldn't be seen. Chrome: runs at 60 fps with no face,
  passes the avatar, head untouched.
- f80d698 examples (6.8): Reach for the Ball (no devices; checked via the Examples panel's Open as
  new: hand exactly on the moving ball, chest within ±0.15 rad, 60 fps; flow deleted), Talking Head
  (Textbox → Speak → Lip Sync + Audio Output), Mirror Me (camera). Boxy: BlinkL/BlinkR, O and E
  mouth shapes (ih/ou/ee/oh bound). 384 nodes.
- Left in Phase 6: 6.6 clips on avatars (`@hackbuild/retarget`, M), 6.7 body → avatar after the
  pose-solver spike (kalidokit vs rig+ik), MMD (needs its folder of textures), a richer wardrobe UI.
  Then the cold review of 1.11.

## 2026-12-01 (later still): 1.11 characters started (`release-1.11`, local, from release-1.10)

- 9a917b4 **Avatar** + drop-in category **Characters** (parity 6.1; decision 15). `@hackbuild/avatar`
  0.1.7 + `@pixiv/three-vrm` 3.6.1 (MIT, pinned; all 17 added packages MIT), loaded lazily with the
  first Avatar. VRM/GLB/glTF/FBX from the library (asset picker) or a URL; expression + amount
  (input overrides), Hide parts (wardrobe by name), clips handed to Clip Player (put on the root),
  status and licence readouts (VRM meta via `checkRedistribution`). `services/visual/avatars.ts`:
  avatars by root `Object3D`; `updateAvatars` runs at the end of each frame (the node state's
  `endFrame`), so later character nodes override the Avatar's own expression. MMD left out (needs its
  folder of textures; three-mmd is a beta). 379 nodes, 22 categories.
- `public/samples/avatar-demo.vrm` ("Boxy", CC0, 43 KB) from `scripts/make-avatar-demo.mjs`: VRM 1.0,
  17 humanoid bones, a mesh per part (Body, Skin, Shoes, Eyes, Mouth, Hat, Antenna), aa/happy/blink
  bound to morphs, a spring antenna. `demo.test.ts` loads it through the real libraries (format,
  bones, Hat part, licence verdict, happy → Smile morph). The package README says no real model had
  been loaded in a browser before: this is the first; **a real VRoid VRM is still untested** (the
  maintainer's to try).
- Chrome (dev, own tab): scratch flow Avatar → Scene 3D → Render 3D → Main Output at 60 fps, status
  and licence on the node, Happy moved the Smile morph to 1, "hat" hid the Hat, Stop detached the
  model, no console errors. Scratch flow deleted (store, IndexedDB, and a `deleted` broadcast for
  the other tab): 50 flows. Note: `flows.deleteFlow` alone leaves the DB row; use the library's path.
- 69ccd6b **Alive** (6.3, `@hackbuild/presence` 0.1.4 + organic): arms down (`restStanceFromThree`, read
  at setup), breath on the chest, gaze toward Look X/Y/Z (avatar-root space) with presence's
  aversions, blink and mood through presence's `Face` (owns moods and the lid; rests at happy 0.25 /
  relaxed 0.3). Breath and gaze are additive: Alive keeps the pose under its addition and what it
  left, and takes its addition off next frame only where the bone still holds what it wrote (so a
  Clip Player before it keeps animating). Removing it restores arms, chest, head and face. Tests run
  the real library on a skeleton; mutation-checked.
- c073920 **Lip Sync** (6.4, `@hackbuild/lipsync` 0.1.5): one Voice wire. `routeSinger` registers each
  bellows voice's audio output with its articulator frame (`services/audio/voiceMouths.ts`), so Lip
  Sync maps the real jaw/lips/tongue (`articulatoryFrame`) to aa/ih/ou/ee/oh; other audio goes
  through an AnalyserNode into `LipSync` level mode (Sensitivity = its gain). Overrides entry points
  lipsync's exact bellows peers at LATCH's copies (it pins bellowsjs 0.5.0; LATCH has 0.5.2).
- Chrome (dev, own tabs, scratch flows deleted each time, 50 flows): Boxy → Alive at 61 fps, arms
  1.18 rad down, head turned, blinks to 0.83, breath cycling; Speak (Metronome 12 bpm) → Lip Sync:
  source "voice" 75/80 samples, all five vowels, Mouth "A" morph to 0.97, no console errors. Each new
  package made Vite re-optimize and reload every :5173 tab once (the maintainer's too).
- e0fdd67 **Look At** + **Reach** (6.5, `@hackbuild/ik` 0.1.4, wasm inlined; `registry/characters/ikLib.ts`).
  Look At: any object's +Z toward a point/target (slerp by Amount); an avatar's chest/neck/head via
  `lookAtChain` (shares 0.15/0.35/0.5, `DEFAULT_LOOK_LIMITS`, Behind output). Reach: `solveTwoBone`
  on upper/lower/hand, point in avatar space (root.localToWorld) or a target object, pole down-back
  in the avatar's frame, Weight. `services/visual/poseLayer.ts` = Alive's take-off logic, shared by
  all three. Chrome: elbow below, head yaw −0.48 toward the point, 60 fps, no errors; the hand 3 cm
  off was put down to frame order, but was the chest spinning (fixed next, 17d122e).
- 383 nodes. Next: 6.2 Face → Avatar (camera: the maintainer answers the permission prompt, so its
  live check is theirs), 6.6 clips via retarget, 6.7 after the pose-solver spike, 6.8 examples
  ("Mirror Me", "Talking Head"). Before 1.11 ships: a cold review of the characters work.

## 2026-12-01 (1.9.0 shipped): audit, branches moved onto main

Maintainer: "ship it. ultrathink audit then update handoff then continue".
- **1.9.0 shipped:** PR #15 squash-merged (a5669e7 "Release 1.9.0 (#15)", tree identical to
  `release-1.9`), annotated tag `v1.9.0` pushed (the release workflow's macOS notarization will fail
  as for every tag since 1.4.3, until Apple's agreement is accepted). latch.design served it within
  minutes: "All Categories (376)", no console errors on a fresh load (read-only, own tab, closed).
- `release-1.10` rebased onto main (`--onto main release-1.9`, identical tree; built in a worktree
  and moved with `reset --keep`, so the dev server's files never changed; backup
  `release-1.10-pre-rebase`). `toolchain-vite8` rebased onto it (only CHANGELOG and HANDOFF
  conflicted, both sides kept; backup `toolchain-vite8-pre-rebase`): gates under Vite 8 OK (390
  files, 4328 tests, lint 0 errors), the production build keeps the player's split (3.5 KB entry that
  only picks a chunk; no Dexie in the entry, boot or payload chunks), and a player link played on
  `vite preview` at 61 fps with no console errors (its localStorage key removed afterwards).
- **Audit, the player on latch.design's origin:** script runs only through the three code-node types
  (`function`, `expression`, `audio-code`), all behind the trust prompt. No `v-html` or `innerHTML`
  takes flow data; the custom-node compiler isn't reachable from a flow; the Emulator's loader script
  is pinned to the EmulatorJS CDN or the same origin; `DOMParser` documents are inert. Cross-tab
  messages carry only flow ids, and the player never saves or announces (no `usePersistence`), so it
  can't change an open editor's flows. So "Play without code" keeps the library out of reach; with
  trusted code it's the open own-origin question (8″).
- `toolchain-vite8` stays one commit on top of `release-1.10` (the dev server on :5173 runs Vite 5
  `node_modules`); fast-forward at 1.10's Prepare, then `npm ci`.
- Next: 1.11 characters on a branch of its own (`release-1.11`, from release-1.10), so 1.10 can
  ship as it is on the maintainer's word: 6.1 Avatar first.

## 2026-12-01 (after the audit): Timeline fixes and the standalone player (`release-1.10`, local)

Maintainer: "audit and then continue. check plan, what more remains. keep going".
- **Audit** of the post-1.9.0 work: the toolchain lockfile changes no runtime package (only `entities`
  7.0.1 hoisted); Timeline fixed (be606d9): track outputs 2–4 show with their controls and every track
  plays (a wire on a hidden one keeps its values), Restart/Play with negative Speed start from the
  end, a shorter Length moves a paused playhead.
- **Standalone player** (1.9.0 item 2; rules 8′, build choices 8″ in the roadmap): `main.ts` picks the
  editor (`appMain.ts`) or the player (`player/boot.ts`) before anything else loads. The player
  decodes `/play#1.<base64url DEFLATE>` (`services/player/payload.ts`: fflate, 20 MB unpack cap),
  scopes IndexedDB to `latch-play-<hash>` (`services/storageScope.ts`; `database.ts` takes its name
  from there and throws if opened first), then mounts `player/PlayerApp.vue`: a Start overlay (what
  the flow can reach), the import trust prompt in `mode="play"` when it has code, then
  `ControlPanelView` with `player` (no layout editing or editor link, Escape only leaves fullscreen,
  a Fullscreen button, scenes recall-only). Sharing (`services/player/share.ts`): Copy Player Link
  and Export Player File in a flow tab's menu; secrets always removed; warns about library files and
  a missing Main Output; the file is script-free HTML with a meta refresh.
- `summarizeFlowTrust` now finds hosts (URLs anywhere, host-like settings, unsaved defaults) and
  lists them; more capability labels (camera = camera or microphone, as the requirement means).
  README's "sandboxed" claim for code nodes corrected.
- Checked in Chrome on :5173: link copied from a scratch flow (1 KB), player overlay, Start plays at
  60 fps, Stop; with a Function node the prompt shows player wording and "Play without code" plays;
  no new database appeared (the flow uses no storage); scratch flow deleted, 50 flows as before.
  Export Player File not clicked (it downloads into the maintainer's folder); unit-tested instead.
- Then: Start-here steps (9984803, decision 14's cheap form: `steps` on snippets, a card on the
  canvas), **Duck** (20dd33e, sidechain at audio rate; checked in Chrome with a meter, no sound out:
  −15.2 dB at Depth 0, −27.9 dB at 0.75), and the player's **cold review**: five findings, all fixed
  (table in `AUDIT_2026-12-01_1.10.md`). Open for the maintainer: the player on its own origin.
- Next: the toolchain branch onto release-1.10 once #15 is in; 1.10 Prepare when the maintainer
  wants it (the player is the headline).

## 2026-12-01 (after Timeline): Vite 8 toolchain step (branch `toolchain-vite8`, local)

- Branched from `release-1.10` and built in a separate worktree, so the dev server on :5173 kept its
  Vite 5 `node_modules`. Vite 8.4, vitest 5.1, @vitest/coverage-v8 5.1, happy-dom 21, @vitejs/plugin-vue
  6.1, electron-vite 6; `@types/node` 20 → 22 (vitest 5 peer). Netlify pinned to Node 24 (Vite 8 needs
  20.19+/22.12+; CI already uses 24).
- Three test incompatibilities, none in app code: happy-dom 21 has a `getContext` that returns null
  (setup's 2D mock now installs when it does), checks `srcObject` is a MediaStream (Screen Capture's fake
  stream gets its prototype), and vitest 5's `vi.fn` arrow mocks can't be `new`ed (STT test).
- Checked: gates (384 files, 4292 tests; lint 47 warnings, as before), `vite build` (licences file
  lists the same packages plus @babel/runtime, MIT), `electron-vite build` (main imports and the CJS
  preload unchanged), dev server on :5174 (377 nodes; Title in 3D plays at 60 fps, no console errors).
  The desktop app itself wasn't launched; CI's four desktop builds cover packaging.
- Vite warns that `vite.config.ts` uses `__dirname` and an extensionless import, which its future
  native config loader won't support. Harmless now.
- Ships with 1.10 (merge `toolchain-vite8` into `release-1.10` once #15 is in), or on its own.
- Next toolchain step: the pinia and vue-router majors with `@lucide/vue`, then TS 6.

## 2026-12-01 (late night): 1.9.0 is PR #15; Timeline on `release-1.10`

- PR #15 (Release 1.9.0) green after re-running mac-arm64 (an expired GitHub asset link while
  downloading Electron, not the code). Preview smoke-tested on the production build (376 nodes,
  Animated Model and Title in 3D run, fonts lazy, no console errors). **Merge waits for the
  maintainer** to listen to the Workstation (decision 16); then tag `v1.9.0`.
- New local branch `release-1.10` (from release-1.9, not pushed): a370791 **Timeline** (8.2; four
  curve tracks with ranges, loop, speed, scrub, Play/Stop/Restart/End) and the Properties panel now
  renders curve and gradient controls (it showed only their labels). 377 nodes.
- When #15 merges (squash): rebase with `git rebase --onto main release-1.9 release-1.10`.
- Next without decisions: the standalone player per decision 8′ (L, security-sensitive: build behind
  the rules as written, cold review before shipping), or the toolchain step (Vite 8 + vitest 5 +
  happy-dom 21).

## 2026-12-01 (night): 1.8.1 shipped; the open decisions taken and built (branch `release-1.9`)

Maintainer: "merge and tag, then think thru the rest … decide what's best and do that".
- **1.8.1 shipped:** PR #14 squash-merged (2d65c40 "Release 1.8.1 (#14)"), annotated tag `v1.8.1`.
  latch.design served 1.8.1 within a minute (361 nodes, no console errors; production checked
  read-only). The release workflow fails on macOS notarization as for every tag since 1.4.3 (Apple
  agreement). `release-1.9` rebased onto main (`--onto main release-1.8.1`, identical tree; backup
  branch `release-1.9-pre-rebase`, local).
- **Decisions 16–22 and 8′** in the roadmap §6. Built, one commit each, failing-first tests:
  af4d3c1 a 1.0 Workstation keeps its mix (no delay, old reverb) when it becomes tracks; 66d73e1 MIDI
  mappings in the tab used last (`services/input/midiOwner.ts`); 2cc462b Copy/Export ask about secrets
  (`utils/secretControls.ts` replace/count, `services/security/exportSecrets.ts`,
  `ExportSecretsModal.vue`); 9d244c8 **Text 3D** (`services/visual/fonts.ts`, opentype.js +
  @fontsource/jetbrains-mono, notices in THIRD_PARTY_NOTICES.md) and examples Title in 3D + Animated
  Model (`scripts/make-clip-demo.mjs` → `public/samples/clip-demo.gltf`); cb28aae **Replicator** +
  **Copy Index** (`engine/expandGraph.ts` `hostsSubflow`, `copyCount`). 376 nodes.
- 5bbaeb3: a flaky live-detection test (one macrotask flush) waits ten turns. The local gate script
  piped through grep and hid a failing exit; it now exits non-zero.
- Not built: the standalone player (rules written, decision 8′); 8.2 timeline; the toolchain step.
- Next: final cold review of what the 1.10 review didn't see, then Prepare 1.9.0, push, PR, CI,
  preview smoke; merge waits for the maintainer's listen (decision 16).

## 2026-12-01 (latest): 1.8.1 is PR #14; 1.9.0 started: subflows run (branch `release-1.9`, local)

**Resume here.** **1.8.1 = PR #14** (`release-1.8.1` pushed; version 1.8.1, CHANGELOG titled; every
check green incl. all four desktop builds and the Netlify preview). **Not merged, not tagged**: merging
deploys latch.design and `v1.8.1` starts the desktop release, both on the maintainer's word.

`release-1.9` (local, from `release-1.8.1`; rebase onto main after #14 is squash-merged):
- cadbe72 label rename undoable (#11); c4f0ff8 Dependabot (grouped minor/patch monthly, no majors);
  e5a7946 HANDOFF entries before November → `archive/HANDOFF_2026-06_to_2026-07.md`; f38b4c1 roadmap
  §2.4 = status of every other plan doc (many headers were stale).
- **Subflow runtime (1.9.0 item 1)**, 569a2cd: `engine/expandGraph.ts` expands instances in
  `updateGraph` (ids `inst/inner`, nested `a/b/c`, recursion/missing → `_expandError` on the node);
  Subflow Input/Output pass-through (executors co-located; `engine/executors/subflow.ts` deleted, no
  hand-wired lifecycle left); outputs and the first inner error folded onto the visible instance
  (`foldSubflowInstances`); `registry/subflows/subflow` is a real node (362) with a Subflow picker
  (`props.optionsFrom: 'subflows'`), so a palette node reuses any subflow; `flows.syncSubflowInstances`
  (App watches `subflowPortsSignature`) writes typed `_dynamic*` ports and prunes wires to removed ports
  (never while the subflow is missing); Ctrl+G types ports from the inside ports and keeps a
  `multiple` input's wires apart; `useExecutionEngine` re-syncs when a used subflow changes.
- fd233ef wires from `_dynamicOutputs` coloured by type; 69fd376 Cmd+Shift+G unpack works on a Mac
  (it opened the create dialog). 46fc4b3 export bundles the subflows a flow uses; merge import
  re-points instances; agent export masks secrets in every flow of a bundle (would have leaked).
- Tests: `tests/unit/engine/subflow-runtime.test.ts` (golden, incl. qualified-id GC and a no-`split('/')`
  guard), `tests/unit/stores/subflow-instances.test.ts` (Ctrl+G doesn't change results, end to end).
  Mutation-checked. Gates: typecheck, lint 0 errors (47 warnings), 4106 tests.
- Chrome (dev): LFO → Add → [Scale] → Monitor, Ctrl+G, play: correct values; second Subflow node from
  the palette picks "Scale" and runs separately; editing inside updates both live; Cmd+Shift+G unpacks
  with the same result; delete + Stop clean; no console errors; 45 flows before and after.

- 976f990 **subflow navigation**: `flows.editStack` + `enterSubflow`/`exitSubflow` (any other
  `setActiveFlow` clears the path); `components/canvas/SubflowBreadcrumb.vue` over the canvas (steps,
  Back, Esc with nothing selected); double-click a Subflow node or Ctrl+E steps in. Help modal updated.
- 51bdbcd **Ramp** (`timing/ramp`: loop phasor / once over a duration, Wrap/Done) and **Edge**
  (`logic/edge`: rising/falling/both, hysteresis) from the June Phase 5 list; example **Laps**. 364 nodes.
  `blur.passes` was already wired (plan line stale).
- PR #14's Netlify preview smoke-tested in Chrome: boots with 361 nodes, MIDI File Song plays at 60 fps,
  both players in step, no console errors (test flow removed from the preview's storage).
- Gates: typecheck, lint 0 errors (47 warnings), 4123 tests.
- f361ea5 **audio modulation inputs** (June Phase 5): Delay feedback/wet, Reverb/Distortion/Bitcrusher
  mix, Filter Q, Compressor ratio as ports, read via `ctx.num`, clamped (delay feedback ≤ 0.95).
  Sidechain left (Tone's Compressor has none).
- b112081 **Lathe 3D, Line 3D** (parity 5.6; `registry/3d/points.ts` parser; Line thin ↔ tube frees what
  it replaces; `dispose3DNode` frees line geometry). Example **Vase and Ring** (checked in Chrome: renders,
  60 fps, no errors). 366 nodes. Text 3D needs a font decision; Heightfield needs the texture paths.

- **Cold review of release-1.9** (`AUDIT_2026-12-01_1.9.md`): 9 findings fixed in 61032bd. Ports now
  come from port nodes (`syncSubflowPorts`); expansion budget `MAX_EXPANDED_NODES` 5000 (a 64-node file
  made 2M nodes); `expandGraph` returns `origin` → engine write-backs (`updateNodeDataInFlow`) and
  `flowOfNode.setExpandedOrigins`; ports sanitised; presets skip secrets (`utils/secretControls.ts`),
  agent export masks presets/scenes; Unpack keeps every wire; resolver subflows only; `editPath`.
  Open: connections inside subflows (which flow's list), masking on the user's own export.
- ab7d7fd subflow port nodes laid out around the content; fit view on step in/out; one-line breadcrumb.
- 3c751d4 **Heightfield 3D** (GPU displacement, own material; example Neon Hills, checked live). 367 nodes.
- 9faf2a5 **ESLint 10** flat config (`eslint.config.js`; typescript-eslint 8, eslint-plugin-vue 10);
  warnings unchanged at 47; tautological tests fixed/removed. Production build checked.
- Dev-only: Vite HMR of the registry glob once hit a SynthNode circular import; a full load is fine.

- 1.10.0 items done ahead (no decisions needed): 3710889 **Pick 3D** (5.7; example Point at It, real pointer
  checked); 1133c48 **Camera 3D modes** orbit/follow/first person + shake (5.3, `@hackbuild/cameras` 0.1.3
  pinned, rigs write a recorder; Fixed default, no migration); 45333d9 **3D Model** (was GLTF Loader; OBJ, FBX,
  USD via lazy loaders, `services/visual/modelFormat.ts`) keeps animations + **Clip Player** (5.4/5.5;
  `services/visual/animation.ts`); dbd3573 **Particles 3D** (5.8; three.quarks 0.18.0 pinned, imported on
  first use into its own 40 KB gz chunk; steps only once inside a Scene, since quarks disposes an orphan
  system; gravity recomputed per frame as world down in the emitter's frame; example Spark Fountain).
  904cd6b **projection mapping** (8.4): Corner Pin, Mesh Warp (2–5 grid, points in node data, resampled
  on resize), Edge Blend; edited by dragging handles on the output via the shared output pointer, with
  overrides while dragging and one commit + one undo step on release (`services/output/handleDrag.ts`,
  math in `services/output/warp.ts`); example Map a Surface. Known gap: a Corner Pin inside a subflow
  can't commit a drag (qualified id), it keeps the override until Stop. 373 nodes, 4203 tests. Left in
  1.10.0: Text 3D (font licence); a Clip Player example needs an animated model file (asset decision).
- Maintainer asks (2026-12-01): be2784c **Bellows Workstation tracks** (up to 8; role + any preset/engine
  + level/pan/octave/density/reverb/mute/solo + activity light; Pad and Harmony roles; level inlet per
  track, Style + Tracks inputs, Track Activity output; node data v2 with migrate; new optional
  `NodeSpec.initialData` applied in `flows.addNode`; widget `tracks` → `TrackListEditor.vue`; model in
  `services/audio/workstation/tracks.ts`). dd26d7e **Envelope Editor** rework (per-stage log shares in
  `utils/envelopeLayout.ts`, release handle, pointer events, value fields, no wheel, fills the panel).
  3e01041 then added the rest of the workbench strip: per-track Hits/Rotate (own Euclidean rhythm on
  the role's notes; drums: hats), lamp row + Step output, delay send (shared tempo-synced delay bus in
  bellowsManager), engine macros (workbench picks; "auto" until moved, reset restores the built value).
- Cold review of 61032bd..3e01041 (docs/agents/AUDIT_2026-12-01_1.10.md): 9 findings + an older texture
  leak, all fixed with failing-first tests in ac7f429. Then **record motion** (8.3): `services/input/
  recordMotion.ts` (recorder, thinning, sampling, sanitize), `stores/motions.ts` (rAF loop → E12
  overrides while running; Stop releases), Record/Stop/Pause/Clear in `ControlBindMenu`, a section in the
  Mappings panel, saved as `flow.motions` (IDB, .latch, duplicate). Loops are seconds, not bars (no global
  transport yet). Slip this round: a Write replaced the existing `services/input/motion.ts` (device
  motion); restored from git before any commit. Check a path is free before creating a file.
- Flow count note: 4 flows appeared 2026-12-01 08:08 (two Untitled, Seed Band, Generative Melody) from
  the maintainer's own tab; browser checks now return to 49.

**Next / waiting on the maintainer:** merge + tag 1.8.1 (#14); the Replicator's behaviour (no design in
any plan; proposal in the session summary); decision 8 (standalone player); audit 1.8.1 item 9 (two
tabs both apply MIDI mappings). Without those: subflow previews/parameters, June Phase 5's audio
modulation ports, the ESLint 10 migration (maintenance track), then 1.10.0's 3D items.

## 2026-12-01 (later): 1.8.1: audit fixes, MIDI learn, MIDI files (branch `release-1.8.1`)

**(Superseded by the entry above.)** Branch `release-1.8.1` from main (b3e4348). The 1.8.0 audit's items 4–8, one commit
each, gates green (typecheck, lint 0 errors, 4049 tests):
- efb6d56 MIDI Clock: Start/Stop vs ticks already queued. `MidiSender.clear()` where the browser has
  `MIDIOutput.clear()` (Chrome doesn't); otherwise Start is timestamped after the last queued tick
  and Stop never overtakes a delayed Start (`ClockSender.start(now, cleared)`, `stop(now)`).
- f94a30b Save errors: save status is module-level (`useSaveStatus()`), status bar "Not saved · Try
  again", one toast per failure run, autosave backs off 2 s → doubling → 60 s (`autosaveDelay`).
- 211a2c7 Node versions: IndexedDB placeholders revive once their type exists
  (`migrateStoredNode(node, getDef)`); nodeType filled before migrating; newer-version data keeps
  its stamp (`versionToSave`, `_savedVersion` on known nodes); LLM reference gives data versions
  (CONDUYT Board = 2); placeholder "Unknown: x" label no longer exported as a rename.
- 6f1e4f5 Cross-tab: per-flow change counter drops a reload overtaken by a delete; a flow deleted
  here and saved by another tab comes back with a note.
- 1ea0afe Schedule sun mode: Days checked on the firing day; search starts a day earlier.
- Chrome (dev): Schedule sunset +480 weekends shows "Next Sat 01:20"; MIDI Clock sends at 128 (no
  device); play/stop clean, no console errors; test flow deleted (45 flows before and after).

Then **2.4 parts 3–4** (2.4 is now complete; details in parity plan §5 2.4 "Done"):
- 425eced **MIDI learn / key mapping**: `services/input/bindings.ts` (rules, `BindingEngine`),
  `stores/bindings.ts` (learn, apply via E12 + commit at rest, flush on Stop/flow switch),
  `ControlBindMenu.vue` (global right-click via `data-bind-node/-control/-action` on BaseNode,
  NodeView, Properties, Control Panel), `MappingsPanel.vue` (sidebar tab 'mappings'). `flow.bindings`
  through file, IndexedDB and cross-tab. `listenMidi` now passes the port name; `midiAllowed()`.
- a4b09eb **MIDI File Player / Recorder** (`registry/connectivity/`), `services/midi/midiFile.ts`,
  example **MIDI File Song** with `public/samples/pentatonic-loop.mid` (original, made with writeMidi).
- Chrome (dev): right-click → Learn key (F → LFO Phase) and Learn MIDI (fake pad → Schedule Fire
  now, fired while playing; CC → Frequency through the override, committed at rest); Mappings tab
  reads well; MIDI File Song plays at 96 BPM, two players in step, 60 fps; Recorder recorded 17
  events and wrote the file (auto-download and assets off). No console errors; 45 flows before and
  after. MIDI permission in this Chrome profile is already "granted" (no prompt appeared).
- Not verified on hardware: learn with a real controller, the player into a real synth, recording
  a real keyboard.
- Gates: typecheck clean, lint 0 errors (47 warnings, unchanged), 4083 tests.

- Cold review: `AUDIT_2026-12-01_1.8.1.md`. 8 findings fixed in cf6abc4 (two High in key learning:
  focus handed back to the control swallowed the learned key; a focused slider swallowed bound
  keys; checked in Chrome after the fix). One open for the maintainer: two tabs both apply MIDI
  mappings (item 9). 4091 tests.

**Next:** 1.8.1 ships on the maintainer's word (version still 1.8.0 in package.json; bump + CHANGELOG
title at ship time). 1.9.0 (subflow runtime, standalone player) only after asking.

## 2026-12-01 (later still): 1.8.0 released and audited

**(Superseded by the entry above.)** **1.8.0 = PR #13**, squash-merged to `main` (deploys latch.design) and tagged
`v1.8.0`. It carries everything from `release-1.8` (per-node migration, cross-tab sync, the 1.7.1
audit fixes, Schedule, port `when`, MIDI service + In/Out/Clock). `hotfix-1.7.2` (local only) is
superseded by 1.8.0 and can be deleted.
- Audit before merging: `docs/agents/AUDIT_2026-12-01_1.8.0.md`. No high findings; three fixed in the
  release (cross-tab Control Panel flip-flop + undo + connections, wire suggestions onto hidden
  ports, MIDI Out gate note-offs); items 4–9 open for 1.8.x.
- Desktop: the `v1.7.1` and `v1.8.0` release runs fail macOS notarization until the maintainer
  accepts Apple's developer agreement; then `gh run rerun <run> --failed` for each tag (Linux and
  Windows build; the GitHub release page is created only when all pass).
- Issue #1 is answered and closed. No open issues.
- Test note: BroadcastChannel reaches other vitest workers in the same process; cross-tab tests
  filter to their own flow ids.

**Next (fresh session):** 1.8.x audit items 4–8, then 2.4 part 3 (MIDI learn + key mapping +
Mappings panel), part 4 (MIDI files), then 1.9.0 (subflow runtime, standalone player). Roadmap §4.

## 2026-12-01 (later): Schedule, port `when`, MIDI rebuilt + MIDI Clock; issue #1 closed

**(Superseded by the entry above.)** Branch `release-1.8` (all gates green, 4033 tests). Still waiting
on the maintainer: the go for `hotfix-1.7.2`, and accepting Apple's developer agreement (then
`gh run rerun 46535251551 --failed`). Issue #1: reply posted and closed on the maintainer's request
(lockfile on main re-checked: nothing required excludes Android).
- f635692 **Schedule** (`registry/timing/schedule`, `services/time/schedule.ts`, croner 11.0.1 MIT
  pinned): times / sunrise-sunset / cron, days filter, Next, Fire now (E5 action). Holds the engine
  only from 90 s before a fire time to 3 s after (`ScheduleWake`). Example Hourly Chime. Chrome:
  held, fired once on time, released.
- ce2a129 **Port `when`**: ports show by control values like controls; a wired port always shows
  (BaseNode `wiredPorts`). Docs list port conditions. CONDUYT Board legacy ports use it.
- 11a1060 **MIDI service** `services/midi/midi.ts` (one MIDIAccess, ports by name, per-subscriber
  listeners, hot-plug, parse/encode); MIDI In/Out rebuilt on it (Device select via
  `deviceType: 'midi-input'|'midi-output'`, listed only when MIDI permission is already granted;
  Messages select; MIDI Out note-off timestamped). Old per-node MIDI maps removed from
  `connectivity/shared.ts`. Tests use `tests/helpers/fakeMidi.ts`.
- 56cd577 **MIDI Clock** (`services/midi/clock.ts`: ClockSender schedules 150 ms ahead with
  timestamps; ClockFollower measures BPM). `services/engineAwake.ts` shared engine hold.
- Not checked on hardware (no MIDI device here; MIDI permission on localhost is still "prompt"):
  MIDI In/Out/Clock with a real controller, a DAW's clock, a hardware synth.

**Next:** 2.4 part 3, MIDI learn + key mapping + Mappings panel (parity plan 2.4; bindings in the
flow next to exposed controls, applied through E12 overrides, `bindable` flag), then part 4 (MIDI
file player/recorder via bellows `parseMidi`/`writeMidi`).

## 2026-12-01: 1.7.1 shipped, audited; 1.8.0 started (branch `release-1.8`, local)

**(Superseded by the entry above.)** 1.7.1 is live (PR #12, d244c79, tag `v1.7.1`). **Desktop release failed:** macOS
notarization got HTTP 403 "A required agreement is missing or has expired": the maintainer must
accept the Apple Developer agreement, then `gh run rerun 46535251551 --failed` (Linux/Windows built;
no GitHub release page until it passes).
- Audit: `docs/agents/AUDIT_2026-11-30_1.7.1.md` (one cold reviewer; 6 findings, all fixed). Two were
  data loss from 1.7.1 (subflow from a self-contained selection never saved; edits during a save lost
  their dirty flag). Those, with three small CONDUYT fixes, are on **`hotfix-1.7.2`** (from main,
  version 1.7.2, gates green, not pushed): ship on the maintainer's word, then merge main into
  `release-1.8` (CHANGELOG conflict: move the three entries under 1.7.2).
- `release-1.8` (local): 6b36b38 per-node migration (`services/nodeMigrations.ts`, registry plugs
  `nodeSpecs` in; file `version` and IndexedDB `nodeVersion` stamps; CLAUDE.md has the authoring
  rule), 9fb1d07 audit fixes, c6dd411 Board data v2 (legacy guess only below v2), fe7602c cross-tab
  sync (`services/crossTab.ts`; checked with two Chrome tabs).
- Known edge: a flow reloaded from another tab doesn't re-sync this tab's Control Panel working set
  (`syncControlPanelFromFlows` carries working-set entries over, which could re-add a removed
  exposure). New flows from other tabs do sync.

**Next:** 2.5 Scheduler, then 2.4 MIDI (roadmap §4, 1.8.0).

---

Entries before December 2026 are archived: November (1.3.0 to 1.7.0, the Nov-23 audit) in
`docs/agents/archive/HANDOFF_2026-11.md`, June–July (modernization, Phase 6, bellows, audits) in
`docs/agents/archive/HANDOFF_2026-06_to_2026-07.md`.
