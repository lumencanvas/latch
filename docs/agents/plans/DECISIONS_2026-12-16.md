# What waits on you (2026-12-16)

## Calls made 2026-12-16 (night), on his "make the right calls"

He handed the calls below over for this session ("make the right calls. get as many nodes as can
be made rust into it"). Each was taken as recommended, and any of them can be reversed:

- **ICU (4): ICU4X.** Done the same night: `latch-intl`, Format Number and Array Sort native.
- **Asset contract (3): accepted as proposed.** `--assets <dir>` with no default, `--pick`,
  `--out`, `--store <file>` with no default. Export with files on `main` stays his: nothing goes
  to `main` from this branch.
- **PNG bytes: the pixels are the contract,** not the encoder's bytes.
- **Browser-only list (8): accepted.** Editor faces get native no-ops.
- **Audio (1): bellowsjs 1.0.0 in the app on this branch, route B first.** The C++ comes from the
  bellowsjs repo at `v1.0.0`.
- **Camera:** no macOS permission prompt was raised. Webcam is ported against a scripted camera
  (done the same night, with Snapshot: five more shipped flows); a live camera stays his call.
  **He allowed the prompt later that night**, and the live camera went in (`--features camera`,
  macOS, ca7c9219).
- **The webhid blue-drop bug:** not reported upstream. Filing it is outward-facing, so it stays
  his.
- **MSRV 1.85 → 1.88:** ICU4X's percent and currency data (`icu_experimental`) needs 1.88. CI
  builds on 1.95, so nothing changes there. Clippy's `collapsible_if` now folds `if let` chains;
  13 places were folded.

Every port that needed no call of yours is native now: 250 of 408 nodes, 25 of 107 shipped flows
(Stream Deck was the last, this evening). Everything below is yours. They are ordered by how much
each one unblocks, with a recommendation each (from the plan named, or marked as mine) and where the
detail lives. Counts are from
`RUST_REMAINING_2026-12-15.md` §1 and `BROWSER_ONLY_2026-12-16.md` §3.

## The three big unblockers

**1. Audio (N6): 52 nodes; audio-output alone blocks 34 flows, the most of any node.**
- Move the app to bellowsjs 1.0.0, which boots on the C++ kernel as wasm. Today the app plays
  0.5.2's TypeScript DSP, and the native build can match the app only once both run the same
  kernel.
- Choose how the native build gets bellows' C++: vendored at the tag, or a git submodule.
- Choose route A (bellows only) or B (Tone stays in the browser).
- Recommendation: 1.0.0 in the app, a submodule at the tag, and route B first.
- Detail: RUST_REMAINING §4 item 10; RUST_REWORK_PLAN §8 decision 2.

**2. The 3D route (decision 3): 43 nodes (33 3D and 10 character nodes); 31 flows.**
- **Taken 2026-12-18 (his word):** three.c, a submodule from his fork `virgilvox/three.c`, with
  additions offered upstream. It draws on latch-gfx's device; see `N9_3D_2026-12-18.md`.
- Is three.c a dependency, pinned and vendored under `native/third_party`? The 2026-12-09 spike
  ran it on wgpu-native.
- Recommendation: the character nodes stay browser-only until this is settled.
- Live2D natively would also need the Cubism SDK for Native and its licence.
- Detail: RUST_REWORK_PLAN §8 decision 3; BROWSER_ONLY §3.

**3. The asset contract: 14 nodes; 31 flows.** These are the file nodes, PNG bytes and the
camera. The proposal is `ASSETS_2026-12-16.md`; its four calls are:
1. Accept the contract itself and the flags' names.
2. Add Export with files on `main`, for flows made on the web.
3. Should `--assets` default to the desktop app's folder? Proposed: no default.
4. Should Store's values get a file (`--store`), and should Export with files carry a flow's
   values? Proposed: the flag with no default, and values exported only when asked.

Two more questions sit with the asset contract:
- **PNG bytes (snapshot, texture-to-data):** is the contract the pixels or the bytes? Chrome's
  encoder can't be matched byte for byte.
- **The camera (webcam, which blocks 29 flows, and webcam-snapshot):** may this Mac show its
  camera permission prompt? Of all single ports, webcam would complete the most flows (+3).

## Smaller, each with a recommendation

| # | Call | Unblocks | Recommendation |
|---|---|---|---|
| 4 | ~~**ICU** for format-number and array-sort~~ | Done 2026-12-16 (night) on ICU4X, completing github-stars | `latch-intl`; V8's table measured in `_semantics/intl.json` (see HANDOFF). |
| 5 | **N7, the in-page models:** their cache is part of the asset contract (3). Also: how close to Chrome's JPEG must a picture sent to an endpoint be (LLM's Image input, Image Captioning and Vision-Language on an endpoint)? | 17 model nodes through ort; text-generation completes llm-poem | The contract as proposed. Mine: for JPEG, as for PNG, the decoded pixels within a tolerance, since the bytes can't match. |
| 6 | **Encoders:** ffmpeg from the system or bundled | 9 nodes (records, CLASP video, ffmpeg) | Native through ffmpeg, because the ffmpeg nodes are already ffmpeg.wasm. System or bundled is the open question. |
| 7 | **OpenCV** as a dependency | 9 cv-* nodes, 5 flows | Native, pinned to the app's opencv.js version, if you accept its size and the Linux CI setup. |
| 8 | **The browser-only list** | MediaPipe (8), text-to-speech, xr-input, device-motion, screen-capture, the emulator… | Accept `BROWSER_ONLY_2026-12-16.md`. Its §6 is how the mark would work. |
| 9 | **audio-code** | 1 node | QuickJS with a frame-time budget that reports overruns, or browser-only. |
| 10 | ~~**Live HID adapter** for Stream Deck~~ | Built the same evening, no call needed: the MIT core protocol ported onto `hidapi` (`--features hid`, `latch run --stream-deck`). What's left is yours only as a check, on your deck (below). | The port found a bug in the app's library: `@elgato-stream-deck/webhid` 7.9.0 pads a feature report a byte short, so a key colour reaches a deck that describes the report as longer than its six bytes without its blue. That is likely every gen2 deck (the library builds its own gen2 commands 32 bytes long), though unconfirmed without one. Worth an upstream report, and a look at Stream Deck colours on `main`. |

## Checks and housekeeping

- **Hardware checks:** BLE (Muse, Buzz, the printers), gamepads, the DMX interface (Open DMX's
  break above all), and a Stream Deck (`cargo build --release -p latch-cli --features hid`, then
  `latch run <flow> --stream-deck any`: keys, colours, and with `--features hid,gpu` the panel
  image). Also a Pi to run on.
- **CI:** libdbus and libudev for a clippy job over `ble`, `gamepad` and `hid`. lavapipe, so the pixel check
  runs in CI.
- **On `main`:** the sin-free hash for Film Grain and Watercolor (their look shifts slightly).
  Two fixes found on this branch also apply to `main` and are ready as PRs when you want them:
  - a5a84021's `isRenderTargetTexture` fix;
  - Graph's Points clamp.
- **PRs #34, #35 and #36:** yours to merge or close.

## Later: running beyond the desktop (N5/K)

These are `RUNTIME_TARGETS_2026-12.md` §12, and they matter once flows run split or on servers:
1. Are the runtime packages open, like the app? Is a hosted platform a product? (This is also
   RUST_REWORK_PLAN §8 decision 6.)
2. The wire between parts. Recommendation: CLASP, with WebSocket as the fallback.
3. The first non-browser target. Recommendation: `node-service` (R2), then `chrome-host` (R3).
4. Code nodes on servers: sandboxed by default, or refused unless the target opts in?
