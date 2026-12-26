# Native MediaPipe Tasks from a Rust desktop host (macOS, Windows, Linux, Pi 4/5), as of 2026-12-20

Bottom line: the official MediaPipe Tasks **C API** (`mediapipe/tasks/c`) now covers every vision and audio task LATCH uses. Google ships it as one native library (`libmediapipe`) inside the PyPI `mediapipe` wheels for all five target platform/arch pairs, including Linux aarch64 since 1.x. Since the web Tasks API runs the same C++ task graphs, calling the C API through `dlopen` from Rust is the route most likely to match JS output, tracking and smoothing included. Rebuilding the graphs over raw TFLite or ONNX models is possible but is a large, lossy port.

## 1. Does MediaPipe ship a usable C API / C++ Tasks API today, which tasks, and how hard is it to build?

### Takeaway
Yes. `mediapipe/tasks/c` has C APIs for face detector, face landmarker, gesture recognizer, hand landmarker, holistic landmarker, image classifier/embedder, image segmenter, interactive segmenter, mask tracker, object detector and pose landmarker. For audio it has audio classifier, embedder, transcriber and text-to-speech. The prebuilt library ships in the PyPI wheels (1.5.0, 2026-12-18) for macOS arm64, Windows x64/arm64 and Linux x86_64/aarch64. Building it from source with Bazel is possible, and a community CI repo does it for all five platforms.

### Cited Findings
- `mediapipe/tasks/c/vision` has these subdirectories: core, face_detector, face_landmarker, gesture_recognizer, hand_landmarker, holistic_landmarker, image_classifier, image_embedder, image_segmenter, interactive_segmenter, mask_tracker, object_detector, pose_landmarker — [GitHub tasks/c/vision](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/c/vision)
- `mediapipe/tasks/c/audio` has audio_classifier, audio_embedder, audio_transcriber, core and text_to_speech. `tasks/c` also has components, core, text, metadata and retrieval — [GitHub tasks/c/audio](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/c/audio), [GitHub tasks/c](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/c)
- The face landmarker C API has `MpFaceLandmarkerCreate`, `MpFaceLandmarkerDetectImage`, `MpFaceLandmarkerDetectForVideo` (takes timestamp_ms), `MpFaceLandmarkerDetectAsync` (live stream with callback), `MpFaceLandmarkerCloseResult` and `MpFaceLandmarkerClose`:
  - Its options are `num_faces`, `min_face_detection_confidence`, `min_face_presence_confidence`, `min_tracking_confidence`, `output_face_blendshapes`, `output_facial_transformation_matrixes`, a result callback and `user_data`.
  - Input is an `MpImagePtr`, "any size with format RGB or RGBA".
  - Functions return `MpStatus`. Error strings are freed with `MpErrorFree()`.
  - The struct has no defaults; zero-initialize it before setting fields.
  - [face_landmarker.h](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/c/vision/face_landmarker/face_landmarker.h)
- `MpBaseOptions` fields:
  - Model input: `model_asset_buffer`/`_count` (model bytes), `model_asset_path` (mmap) and `file_descriptor`.
  - `delegate` enum: DEFAULT=0, CPU=1, GPU=2, EDGETPU_NNAPI=3, NPU=5.
  - CPU: `cpu_num_threads`, `cpu_use_xnnpack`.
  - GPU: `gpu_backend` (DEFAULT/OPENGL/OPENCL/WEBGPU), plus kernel cache and serialized model paths.
  - LiteRT runtime handles.
  - The header does not say which GPU backend works on which OS.
  - [base_options.h](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/c/core/base_options.h)
- Release notes for the 1.x line (2026, years inferred from the PyPI dates):
  - **v1.0.0 (28 Jul):** "Enforce namespacing conventions for MediaPipe Tasks C and Python APIs" (the `Mp*` prefixes). Dropped "macOS prebuilts" and the LLM Inference Engine.
  - **v1.1.0 (7 Oct):** Added an audio embedder C API. Upgraded LiteRT to 2.2.0. Replaced the LiteRT delegate with a `use_litert` BaseOptions option.
  - **v1.1.1:** LiteRT 2.3.0.
  - **v1.2.2:** Added `MpBaseOptionsFree`.
  - **v1.2.3:** Migrated AudioClassifier to the C API on iOS. Forwarded "BaseOptions app telemetry".
  - **v1.3.0 (3 Dec):** Made the headers valid C99. Added CPU/GPU/NPU delegate options to `MpBaseOptions`. Added `user_data` and `error_msg` to the live-stream callbacks, described as "source-incompatible for C callers". Packed 3-channel Metal output tensors.
  - **v1.4.0 (11 Dec):** Added macOS 14 support and macOS arm64 XCFramework slices. Removed InteractiveSegmenterLegacy.
  - **v1.5.0 (18 Dec):** Added the desktop WebGPU delegate. Renamed VideoTracker to MaskTracker. Removed deprecated TFLite embedder fields.
  - [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)
- PyPI `mediapipe` 1.5.0 (2026-12-18) ships only `py3-none` wheels (no sdist): win_arm64, win_amd64, manylinux_2_28_x86_64, **manylinux_2_28_aarch64**, macosx_11_0_arm64. Earlier releases: 1.4.0 (Dec 11), 1.3.0 (Dec 3), 1.2.3 (Nov 11), 1.2.0 (Oct 27) — [PyPI mediapipe files](https://pypi.org/project/mediapipe/#files)
- Since about 0.10.30 the Python Tasks API is a ctypes bridge over the C API library. v0.10.32 moved FaceLandmarker, HandLandmarker, PoseLandmarker, ObjectDetector and others onto it, and added a dispatcher that routes every C API call through one thread — [DeepWiki Python integration](https://deepwiki.com/google-ai-edge/mediapipe/4.4-python-integration), [v0.10.32 release](https://github.com/google-ai-edge/mediapipe/releases/tag/v0.10.32)
- Windows: since 0.10.30 the wheel loads `libmediapipe.dll` through ctypes. The DLL is not code-signed, so Windows 11 Smart App Control blocks it (WinError 4551) — [issue #6390](https://github.com/google-ai-edge/mediapipe/issues/6390)
- Source builds: tqphan/libmediapipe builds `libmediapipe` in GitHub Actions from the open-source tree:
  - It includes every Tasks C API except the retrieval components, which need SQLite from v1.4.0.
  - Targets: Linux x86_64 and arm64 (Clang 18, Ubuntu 24.04, **glibc 2.39+**), Windows x86_64 (clang-cl and VS2022, ships an opencv_world DLL), Windows arm64 (Win11 on Arm) and macOS arm64 (macOS 12+). OpenCV 4.14 is statically linked except on Windows x86_64.
  - Apache-2.0 licence files are shipped.
  - [tqphan/libmediapipe](https://github.com/tqphan/libmediapipe)
- A RISC-V wheel port builds `//mediapipe/tasks/c:libmediapipe.so` with Bazel and retags it as py3-none — [riseproject python-wheels PR #2104](https://github.com/riseproject-dev/python-wheels/pull/2104)

### Inferences
- Pi 4/5: the manylinux_2_28_aarch64 wheel needs glibc 2.28 or newer, so it should load on 64-bit Raspberry Pi OS Bookworm or Trixie. Their glibc versions are not sourced here; verify on the device. 32-bit Pi OS gets no prebuilt. tqphan's arm64 build needs glibc 2.39, so it does not fit Bookworm, which is older.
- "Dropped macOS prebuilts" in v1.0.0 conflicts with PyPI shipping a macosx_11_0_arm64 wheel in 1.5.0. It probably refers to x86_64 macOS or a Bazel/Swift prebuilt artifact, not the wheel's dylib. Treat it as unclear and check the 1.5.0 wheel contents directly.
- The C ABI is still moving: v1.0 renames, a v1.3 callback signature change, v1.5 field removals. Pin one MediaPipe version and regenerate bindings per bump. Do not chase the latest.
- On Windows, Authenticode signing matters for a shipped app. A self-built DLL can be signed with LATCH's own certificate. Google's unsigned wheel DLL cannot be, so it is a poor thing to redistribute.
- Licensing: MediaPipe is Apache-2.0 and is compatible with bundling in an MIT app, provided its LICENSE and NOTICE ship alongside.

### Gaps
- I did not open `face_landmarker_result.h`, `pose_landmarker_result.h` or `image.h`. The exact result struct layouts (world landmarks, segmentation mask as MpImage, blendshape category names) and the pixel formats MpImage accepts (BGRA?) are unconfirmed.
- No source says which GPU backend works on desktop through the C API: Metal on macOS, OpenGL/OpenCL on Linux, or the new desktop WebGPU delegate. CPU with XNNPACK is the safe assumption.
- Bazel build time and difficulty on macOS arm64 and the Pi are not quantified. tqphan avoids local builds entirely.

## 2. Existing Rust crates and bindings

### Takeaway
One live crate exists: `mediapipe` on crates.io (nikicat/mediapipe-rs, Apache-2.0). It is a safe `dlopen` wrapper over the Tasks C API, but it covers only face detection and face landmarks and targets 0.10.35. The other crates are stale. LATCH would write its own thin bindings for the remaining tasks, following the same pattern, or contribute them upstream.

### Cited Findings
- nikicat/mediapipe-rs: "Safe Rust bindings to the MediaPipe Tasks C API":
  - It `dlopen`s `libmediapipe` on first use. By default it downloads the library (about 34 MB) from the official PyPI wheel, checks a SHA-256 pinned at compile time and caches it under XDG cache. `MEDIAPIPE_LIB` overrides the path, and the `download` feature can be turned off.
  - Prebuilt platforms: linux-x86_64, macos-aarch64, windows-x86_64, windows-aarch64. It says no linux-aarch64 wheel exists; that was true for 0.10.35, and PyPI 1.5.0 now has one.
  - It targets MediaPipe v0.10.35 and handles both the pre- and post-`Mp*`-rename ABIs: commit 75c9711a3 (2026-05-14) added `file_descriptor` to BaseOptions, growing it from 56 to 72 bytes. The layout is selected at load time by probing for the symbol `MpInteractiveSegmenterLegacyCreate`.
  - Only face detection and face landmarks are implemented; `docs/adding-a-task.md` gives a recipe for the other 14 tasks.
  - Live stream is flow-limited and drops frames. It allows 8 static callback slots because the C callback then had no `user_data`, which v1.3.0 has since added. GPU is not mentioned. The repo has 8 commits and 1 star. MSRV is 1.85. It is Apache-2.0.
  - [nikicat/mediapipe-rs](https://github.com/nikicat/mediapipe-rs), [docs.rs mediapipe](https://docs.rs/mediapipe/latest/mediapipe/)
- Its ABI probe symbol, `MpInteractiveSegmenterLegacyCreate`, was removed in v1.4.0, so the crate's auto-detection likely breaks on 1.4 and later — [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases) (v1.4.0 "removed InteractiveSegmenterLegacy")
- `ux-mediapipe` v0.1.0 dates from about 2021 and binds the old C++ framework through OpenCV, protobuf and Bazel — [crates.io ux-mediapipe](https://crates.io/crates/ux-mediapipe), [lib.rs](https://lib.rs/crates/ux-mediapipe)
- ahirner/media-rust-pipe is an old bridge to the MediaPipe framework with no recent activity. A 2021 Rust forum thread found no usable bindings — [media-rust-pipe](https://github.com/ahirner/media-rust-pipe), [Rust forum](https://users.rust-lang.org/t/rust-with-mediapipe/66938)
- Fork SAGAAIDEV/mediapipe-rs has the same description — [GitHub](https://github.com/SAGAAIDEV/mediapipe-rs)

### Inferences
- That crate is a useful reference but too small and too far behind (0.10.35, broken ABI probe) to depend on. Bindings for about 8 tasks against one pinned version are a modest amount of `bindgen`-plus-safe-wrapper work.
- Downloading the native library at runtime does not fit "the desktop app bundles everything". Ship the `.dylib`/`.dll`/`.so` inside the app bundle and load it from there.

### Gaps
- Whether the PyPI wheel's library exports every vision and audio C symbol LATCH needs, especially `MpAudioClassifier*` and holistic, is not confirmed. Check with `nm` on the 1.5.0 wheel.

## 3. Raw .tflite via LiteRT, or ONNX via `ort`, with the graph logic rebuilt by hand

### Takeaway
It is possible, since `.task` files are zip bundles of `.tflite` models plus metadata, but it means porting a lot of graph logic. Face landmarker alone needs the detector graph, anchor decoding and NMS, ROI from landmarks, a previous-frame loopback, tracked/detected rect association using IoU, landmark smoothing, the face-geometry graph for the transformation matrix, and the blendshape graph. Every task needs its own equivalent. All of it is documented only as C++ source (`tasks/cc/...`), not as a spec. Rust LiteRT bindings exist (`litert`, `google-ai-edge-litert`, `edgefirst-tflite`). Even so, this route gives up the strongest parity argument.

### Cited Findings
- `face_landmarker_graph.cc` (about 600 lines) composes:
  - `FaceDetectorGraph`, skipped in stream mode when tracking succeeds.
  - `MultiFaceLandmarksDetectorGraph`, which outputs `NORM_LANDMARKS` and `FACE_RECTS_NEXT_FRAME`.
  - `PreviousLoopbackCalculator`, `NormalizedRectVectorHasMinSizeCalculator`, `AssociationNormRectCalculator` (uses `min_tracking_confidence` as the similarity threshold) and `ClipNormalizedRectVectorSizeCalculator`.
  - `FaceGeometryFromLandmarksGraph` for the transformation matrix, with an optional ENVIRONMENT side packet.
  - `ImagePropertiesCalculator`.
  - Blendshapes are configured via `FaceBlendshapesGraphOptions` inside the landmarks detector.
  - Smoothing is the `smooth_landmarks` option and is allowed only when `num_faces == 1`.
  - [face_landmarker_graph.cc](https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/mediapipe/tasks/cc/vision/face_landmarker/face_landmarker_graph.cc)
- The face_landmarker directory also has `face_blendshapes_graph.cc`, `face_landmarks_detector_graph.cc`, `tensors_to_face_landmarks_graph.cc`, `face_landmarks_connections.h` and protos — [GitHub tasks/cc/vision/face_landmarker](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/cc/vision/face_landmarker)
- The `face_landmarker.task` bundle combines BlazeFace detection, FaceMesh V2 (478 3D landmarks) and Blendshape V2 (52 coefficients); the blendshape model takes the mesh model's output — [HF litert-community/MediaPipe-FaceLandmarker](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker), [Face Landmarker guide](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
- Rust LiteRT options:
  - `litert` (ldoguin/litert-rs) 0.3: safe CompiledModel/TensorBuffer/GPU wrappers, plus `litert-sys` over the LiteRT 2.x C API, with headers vendored from litert-v2.1.4.
  - `google-ai-edge-litert`: wraps Environment, Model, CompiledModel and TensorBuffer.
  - `edgefirst-tflite`: covers both the classic `TfLite*` Interpreter and LiteRT CompiledModel, and reports when the LiteRT symbols are missing.
  - [litert-rs](https://github.com/ldoguin/litert-rs), [docs.rs google-ai-edge-litert](https://docs.rs/google-ai-edge-litert/latest/litert/), [EdgeFirstAI/tflite-rs](https://github.com/EdgeFirstAI/tflite-rs), [LiteRT CompiledModel C++ ref](https://developers.google.com/edge/api/litert/c/classlitert/1-1-compiled-model)
- LiteRT is what MediaPipe runs on internally: 2.2.0 in v1.1.0, 2.3.0 in v1.1.1 — [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)

### Inferences
- A per-task port (detector, ROI loop, smoothing, geometry) is many weeks of work per complex task, and the parity risk sits mostly in the tracking and smoothing details, not the tensors. With the C API available, this route is a fallback only. Two cases where it could make sense: a single-model task like YAMNet, if the C API were unavailable, and a platform with no libmediapipe at all, such as 32-bit Pi OS.
- ONNX conversion (tf2onnx/tflite2onnx) adds a second numerical drift on top of the graph port. I found no evidence it helps here beyond reusing `ort`.

### Gaps
- I found no sourced accuracy comparison of PINTO0309's ONNX face mesh, BlazePose or blendshape ports against official MediaPipe; the search returned only official pages. Not verified.
- I did not fetch the one-euro/velocity smoothing calculator parameters (`LandmarksSmoothingCalculator`) used by `smooth_landmarks`.

## 4. LiteRT's current state and licensing

### Takeaway
LiteRT (formerly TFLite) is at 2.x with the CompiledModel ("LiteRT Next") API, and MediaPipe 1.x is built on LiteRT 2.3. MediaPipe exposes CPU (XNNPACK), GPU (OpenGL/OpenCL/WebGPU backends, plus Metal), and NPU delegates through `MpBaseOptions`. Both projects are Apache-2.0.

### Cited Findings
- LiteRT upgrades and option changes in MediaPipe 1.1.x; v1.3.0 added "descriptive errors for unsupported GPU delegate configurations" and packed Metal 3-channel outputs; v1.5.0 added the desktop WebGPU delegate — [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)
- Base options expose `cpu_use_xnnpack`, `cpu_num_threads` and a GPU backend enum that includes WEBGPU — [base_options.h](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/c/core/base_options.h)
- MediaPipe and OpenCV are Apache-2.0 — [tqphan/libmediapipe](https://github.com/tqphan/libmediapipe), [nikicat/mediapipe-rs](https://github.com/nikicat/mediapipe-rs)

### Inferences
- The desktop WebGPU delegate is interesting because LATCH already runs on wgpu. It is new (2026-12-18) and has no documentation I could find, so start on CPU with XNNPACK. That is also what the Pi will use.

### Gaps
- The README of the LiteRT repo itself (google-ai-edge/LiteRT) was not fetched. Details on the Metal delegate for macOS desktop and XNNPACK performance on the Pi 4/5 are unsourced.

## 5. How others run MediaPipe natively outside Python, and how close they get

### Takeaway
homuler/MediaPipeUnityPlugin (MIT, C# over a Bazel-built MediaPipe) is the long-running desktop precedent. It wraps the Tasks APIs, including Audio Classifier, but is pinned to 0.10.22 and is CPU-only on macOS and Windows. Native Tasks use in 2026 has converged on the C API: Python uses it since 0.10.30, iOS/Swift since 1.2.3, and Flutter, mediapipe-rs and libmediapipe as well.

### Cited Findings
- MediaPipeUnityPlugin:
  - It targets MediaPipe 0.10.22 and implements Tasks C# APIs for object detection, image segmentation, hand, face and pose landmarkers, gesture recognition and audio classification.
  - Legacy solutions are no longer supported.
  - "GPU mode is not supported on macOS and Windows."
  - Desktop hosts: Linux AMD64, macOS x86_64/ARM64, Windows x86_64.
  - It is MIT, with MediaPipe under Apache 2.0. Users must build the native library themselves (`build.py --desktop cpu`). It has 856 commits and 49 open issues.
  - [homuler/MediaPipeUnityPlugin](https://github.com/homuler/MediaPipeUnityPlugin)
- Release notes record that iOS tasks were migrated to the C API (v1.2.3) and that Flutter hosts were added to the C API (v1.1.1) — [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)

### Inferences
- Plugins that link the same C++ graphs get identical behaviour up to float differences. Reimplementations (OpenCV or ONNX ports) do not, and their output fidelity has not been documented (see the gap in section 3).

### Gaps
- No sourced numbers on how closely homuler's output, or C# and OpenCV ports, match the official output.

## 6. YAMNet audio classifier natively

### Takeaway
Use `MpAudioClassifier` from the C API with the same `yamnet.tflite` the web uses. It runs MediaPipe's own audio preprocessing, so the six flows that depend on it should match within tolerance. If that path is not available, YAMNet is the easiest model to port by hand: one model, documented log-mel parameters, sigmoid over 521 AudioSet classes.

### Cited Findings
- The C API audio directory contains `audio_classifier` — [GitHub tasks/c/audio](https://github.com/google-ai-edge/mediapipe/tree/master/mediapipe/tasks/c/audio)
- YAMNet parameters:
  - Audio: sample_rate 16000; STFT window 0.025 s, hop 0.010 s.
  - Mel: 64 bands, 125–7500 Hz, log offset 0.001.
  - Patches: window 0.96 s, hop 0.48 s.
  - Output: 521 classes, sigmoid activation.
  - [tensorflow/models yamnet params.py](https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/params.py)
- AudioClassifier was migrated onto the C API on iOS in v1.2.3, so the C path is the one Google itself uses — [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)

### Inferences
- Resample the host's capture rate (48 kHz is typical) to what the C API expects, or pass the sample rate in the audio data struct. The Tasks audio classifier resamples internally; whether it takes non-16k input in C is unconfirmed.

### Gaps
- `audio_classifier.h` and `audio_data.h` were not opened: the input struct, streaming mode and sample rate handling are unconfirmed. Whether the MediaPipe `yamnet.tflite` embeds the mel frontend or relies on MediaPipe's preprocessing is not confirmed either.

## 7. What is impossible natively, or carries real risk, and why

### Takeaway
Nothing in LATCH's MediaPipe set is impossible natively. Every task has a C API. The real limits are these:
- **Bit-exact parity with JS is unachievable.** The web build is wasm with SIMD, XNNPACK and possibly WebGL/WebGPU delegates, and native kernels differ. Measured tolerance, already decided, is the right bar.
- **ABI churn.**
- **Official wheel binaries carry telemetry and are unsigned.**
- **32-bit Pi OS has no prebuilt.**
- **Live-stream mode drops frames by design.** Use VIDEO mode with monotonic timestamps for deterministic per-frame output, which is also what gives JS-like tracking and smoothing.

### Cited Findings
- Live stream is flow-limited and lossy. Video mode processes every frame and keeps state across monotonic timestamps — [nikicat/mediapipe-rs](https://github.com/nikicat/mediapipe-rs), [face_landmarker.h](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/c/vision/face_landmarker/face_landmarker.h)
- Smoothing is applied only in tracking (stream/video) modes with `num_faces == 1`; asking for smoothing with more faces is an error — [face_landmarker_graph.cc](https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/mediapipe/tasks/cc/vision/face_landmarker/face_landmarker_graph.cc)
- Telemetry: the tqphan claim is that PyPI wheels from 0.10.35 on ship a Google-internal build of `libmediapipe` with the Clearcut usage logger, uploading to play.googleapis.com. Public source builds omit it, because the prebuilt is copied in only if `tasks/c/prebuilts/` exists. This is unverified third-party testimony, partly corroborated by release notes about "MediaPipe Tasks telemetry fields" (v1.2.0) and "Forward BaseOptions app telemetry" (v1.2.3) — [tqphan/libmediapipe](https://github.com/tqphan/libmediapipe), [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)
- The Windows wheel DLL is unsigned and blocked by Smart App Control — [issue #6390](https://github.com/google-ai-edge/mediapipe/issues/6390)
- The C ABI broke at v1.0 (renames), v1.3 (callback signature) and v1.5 (removed fields) — [MediaPipe releases](https://github.com/google-ai-edge/mediapipe/releases)

### Inferences
- **Recommendation:**
  1. Build `libmediapipe` from source in CI at one pinned tag (for example v1.5.0), following tqphan's workflow. This drops the telemetry, lets us sign the binaries with our own keys, and controls the glibc floor: build the Pi target on Bookworm, or in a manylinux_2_28 container.
  2. Bundle the library and the `.task` models in the app and `dlopen` it from Rust.
  3. Write LATCH's own `bindgen` plus safe wrappers for the 8 tasks, using mediapipe-rs as the pattern. Use the v1.3 or later `user_data` callbacks, or avoid callbacks entirely with `DetectForVideo` called from a worker thread fed by the AVFoundation frames, converted BGRA to RGBA (or RGB).
  4. Run on the CPU with XNNPACK everywhere first. Try GPU or WebGPU later.
  5. Validate parity by replaying recorded frames and audio through the JS Tasks API and native VIDEO mode, then compare within tolerance.
  6. Interim option: while the CI build is set up, load the 1.5.0 PyPI wheel's library for development only. Do not ship it, because of the telemetry and signing issues.
- **Fallback for any task the C API lacks or breaks:** LiteRT through `litert`/`edgefirst-tflite` with the graph ported by hand. Of all the tasks, YAMNet is the most practical fallback.
- **Rejected:** ONNX conversion via PINTO-style ports. It adds unmeasured drift and still requires the full graph port.

### Gaps
- No source confirms that the JS tasks-vision VIDEO mode and the native C VIDEO mode use identical smoothing configs. The design suggests they do, since both are built from the same `tasks/cc` graphs, but this was not verified from the web build sources.
- Pi 4 frame rates for the face, pose and hand landmarkers on CPU with XNNPACK are not sourced.
