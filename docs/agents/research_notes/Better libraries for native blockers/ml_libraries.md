# Existing Rust (and C-API) libraries that already do the transformers.js / MediaPipe glue, as of 2026-12-20

Scope: this note is for LATCH's native Rust host. The earlier notes (`Native routes for browser only nodes/onnx_models.md` and `mediapipe.md`) chose `ort` 2.0.0-rc.15 over the same ONNX files, and the MediaPipe Tasks C API. They found the cost is in porting the glue. This note asks which pieces of that glue someone has already written.

Method: crates.io API metadata (version, date, licence), plus GitHub READMEs and source read through `gh api`, plus web search for Janus and MediaPipe ports. Versions and dates are as crates.io and GitHub reported them on 2026-12-20.

Summary table (details and citations below):

| Glue / blocker | Best existing piece | Close to transformers.js? |
|---|---|---|
| Tokenizers / chat templates | `tokenizers` 1.0.0 + `minijinja` 3.1.0 | Same `tokenizer.json`. Jinja is reimplemented. |
| Image processors (resize, normalise, pad) | No general crate. Per-model code exists in `usls` and `rten-examples`. | Per model only. Filters differ (usls uses Lanczos3/CatmullRom/Bilinear per model). |
| Generation loop + KV cache | `rten-generate` 0.28.0 (Optimum-style exports); usls per-model loops on `ort`; ORT GenAI 0.20.0 (C API, no Rust crate) | rten-generate is closest. ORT GenAI needs a hand-written `genai_config.json`. |
| Whisper log-mel + decode | `rten-examples/whisper.rs` (Rust port of `log_mel_spectrogram` + `rten-generate`); sherpa-onnx 2.0.4 (own exports); whisper-rs 0.16.0 (ggml) | rten's port is closest to the HF Optimum path. |
| SmolVLM image splitting | usls (`src/models/vlm/smolvlm`) | Implements splitting, `<row_r_col_c>` tokens and the KV loop on `ort`. |
| Florence-2, Moondream2 | usls | Yes, on `ort`. File names are re-hosted. |
| SAM / SlimSAM | rten `segment_anything` example (names SlimSAM; Optimum export); usls SAM/SAM2/MobileSAM/EdgeSAM (own exports); candle SAM (safetensors) | rten matches the Optimum graph that Xenova/slimsam uses. |
| YOLO / DETR / RT-DETR / D-FINE / depth | usls (YOLOv5–26, RT-DETR v1/2/4, D-FINE, Depth Anything v1–3); rten (DETR, Depth Anything, YOLO) | Good. usls mostly uses its own exports. |
| Embeddings | fastembed 8.0.0 (all-MiniLM-L6-v2, bge-small-en-v1.5) | Same models. Qdrant's ONNX exports, not Xenova's. |
| Demucs STFT/iSTFT | stem-splitter-core 1.3.0 (Rust STFT around an htdemucs ONNX on `ort`); demucs.cpp (C++17, ggml/Eigen, MIT) | Nearest match. Not verified against StemSplitio's graph I/O. |
| Basic Pitch post-processing | **basic-pitch-rs 0.2.1** (2026-12-16). Parity-tested against Python, runs the official `nmp.onnx` on tract or ort. | Matches Python exactly. Python vs basic-pitch-ts is untested. |
| Janus-Pro-1B generate loop | **Nothing.** llama.cpp and the mistral.rs fork inference.rs do Janus understanding only. | — |
| Text-to-image alternative | stable-diffusion.cpp (MIT, daily builds) via `diffusion-rs` 0.1.20; candle SD-Turbo/SDXL-Turbo/FLUX.1-schnell/Z-Image | Different model. |
| MediaPipe Tasks | Own bindings over the C API. Partial crates: `mediapipe` 0.1.0 (face only), `mediapipe_core` 0.3.0 (pose/object/gesture/audio, C API v1.0.0). | Only the C API matches. |

---

## 1. Rust crates that give transformers.js-like pipelines over ONNX

### Takeaway
Nothing is a general "transformers.js for Rust". No crate reads `preprocessor_config.json` and `generation_config.json` and runs any onnx-community export. The two closest are model zoos:
- **usls**, on `ort`. It covers YOLO, SAM, depth, Florence-2, Moondream2 and SmolVLM with their pre- and post-processing.
- **rten plus rten-examples**. Its examples consume Hugging Face Optimum exports, the same lineage as the Xenova and onnx-community files, and several ship Python reference scripts for comparison.

fastembed covers the embedding node. The once-promising high-level crates (kalosm, rust-bert) are stale.

### Cited Findings
- **usls**:
  - Crates.io latest is 0.2.0-alpha.3 (2026-02-05), MIT, "A Rust library integrated with ONNXRuntime, providing a collection of ML models". — [crates.io](https://crates.io/api/v1/crates/usls)
  - Its `main` branch is at 0.2.0-alpha.4 and pins `ort = "=2.0.0-rc.13"`. It has features for coreml, xnnpack, directml, webgpu and more. Last push 2026-07-30 ("chore: update ort to 2.0.0-rc.13"). — [usls Cargo.toml](https://github.com/jamjamjon/usls/blob/main/Cargo.toml); [usls commits](https://github.com/jamjamjon/usls/commits/main)
  - The README says it is "a personal project maintained in spare time".
  - Its precision support lists "FP32, FP16, INT8, UINT8, Q4, Q4F16, BNB4", and "All ONNX models are available from the [jamjamjon/assets] repository", meaning its own re-hosted exports. — [usls README](https://github.com/jamjamjon/usls)
  - The README model table covers YOLOv5–v13 and YOLO26 (detect/segment/pose/classify/obb), RT-DETR v1/v2/v4, RF-DETR, D-FINE, SAM, SAM-HQ, MobileSAM, EdgeSAM, SAM2, SAM3, FastSAM, RMBG, BEN2, BiRefNet, MediaPipe Selfie segmentation, RTMPose/DWPose/RTMW/RTMO, OWLv2, YOLO-World, CLIP/SigLIP/DINOv2/v3, Depth Anything v1/v2/v3, DepthPro, BLIP, Florence2, Moondream2, SmolVLM, SmolVLM2, FastVLM and TrOCR. — [usls README](https://github.com/jamjamjon/usls)
- **rten**:
  - rten 0.28.0, rten-generate 0.28.0 and rten-imageproc 0.28.0 all date from 2026-11-08 and are MIT OR Apache-2.0. — [crates.io rten](https://crates.io/api/v1/crates/rten), [rten-generate](https://crates.io/api/v1/crates/rten-generate), [rten-imageproc](https://crates.io/api/v1/crates/rten-imageproc)
  - The repo was pushed 2026-12-20. — [GitHub](https://github.com/robertknight/rten)
  - rten-examples covers clip, imagenet, deeplab, depth_anything, detr, distilvit (captioning), nougat, rmbg, segment_anything, trocr, yolo, bert_qa, gpt2, jina_similarity, llama, modernbert, qwen2_chat, byt5_g2p, kokoro, piper, silero, wav2vec2 and whisper.
  - "Some of the examples have reference implementations in Python using PyTorch and Transformers… `src/{example_name}_reference.py`" enable output comparison. — [rten-examples README](https://github.com/robertknight/rten/blob/main/crates/rten-examples/README.md)
  - The detr, segment_anything and qwen2_chat examples tell you to make the model with `optimum-cli export onnx --model …`. — [detr.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/detr.rs), [segment_anything.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/segment_anything.rs), [qwen2_chat.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/qwen2_chat.rs)
- **fastembed** 8.0.0 (2026-12-16), Apache-2.0, uses `ort`. Its models include BAAI/bge-small-en-v1.5 (the default), sentence-transformers/all-MiniLM-L6-v2, gte-base/large-en-v1.5, CLIP ViT-B/32 text and vision, and bge rerankers. Quantized variants have a `Q` suffix. — [crates.io](https://crates.io/api/v1/crates/fastembed); [fastembed-rs README](https://github.com/Anush008/fastembed-rs)
- **candle-transformers** 0.11.1 (2026-10-31), MIT OR Apache-2.0. It has hand-written Rust models over safetensors/GGUF.
  - Examples include whisper, segment-anything, depth_anything_v2, moondream, blip, yolo-v8, dinov2, vit, mobilenetv4, stable-diffusion, flux, z_image, lfm2, gemma4 and qwen.
  - It also has `onnx` and `onnx-llm` examples. — [crates.io](https://crates.io/api/v1/crates/candle-transformers); [candle examples dir](https://github.com/huggingface/candle/tree/main/candle-examples/examples)
- **mistral.rs**: crates.io `mistralrs` is at 0.8.1 (2026-04-02), MIT, but GitHub releases reached v0.9.5 (2026-10-19). Its README advertises "text, vision, video, and audio, speech generation, image generation, and embeddings in one engine" over HF safetensors/GGUF/UQFF, not ONNX. — [crates.io](https://crates.io/api/v1/crates/mistralrs); [mistral.rs README](https://github.com/EricLBuehler/mistral.rs); [releases](https://github.com/EricLBuehler/mistral.rs/releases)
- **Stale or absent**:
  - kalosm 0.4.0 was last updated 2025-02-09, and segment-anything-rs (also floneum) is 0.4.0 from 2025-02-09. — [crates.io kalosm](https://crates.io/api/v1/crates/kalosm), [segment-anything-rs](https://crates.io/api/v1/crates/segment-anything-rs)
  - rust-bert 0.23.0 was last updated 2024-09-29. — [crates.io](https://crates.io/api/v1/crates/rust-bert)
  - No crate named `transformers` exists on crates.io; the API returned not-found. — [crates.io](https://crates.io/api/v1/crates/transformers)
- **Support crates**:
  - `tokenizers` 1.0.0 (2026-12-15) and `hf-hub` 1.0.0 (2026-07-10), both Apache-2.0. — [tokenizers](https://crates.io/api/v1/crates/tokenizers), [hf-hub](https://crates.io/api/v1/crates/hf-hub)
  - `minijinja` 3.1.0 (2026-11-07), Apache-2.0, for `chat_template`. — [crates.io](https://crates.io/api/v1/crates/minijinja)
- **New pre-release stacks** (watch, do not adopt):
  - nxrt (justinchuby; repo renamed from onnx-genai). It calls itself "an end-to-end inference stack in Rust", with ORT as "an optional reference", and warns "Pre-release: APIs and model contracts are evolving". — [nxrt README](https://github.com/justinchuby/nxrt)
  - oxinfer 0.0.46 (2026-12-20), MIT, "Local inference in pure Rust for language, vision, image, speech and embedding models". — [crates.io](https://crates.io/api/v1/crates/oxinfer)

### Inferences
- For the vision nodes, the best leverage is to read usls's per-model `config.rs`/`impl.rs`, which hold resize mode, filter and mean/std, and rten's Optimum-based examples. Vendor or port the pieces rather than depend on them wholesale:
  - usls is alpha, single-maintainer, pinned to an older `ort` rc than LATCH's rc.15, and loads its own re-hosted files.
  - rten-examples is examples code, not a library API.
- Neither replicates transformers.js's resampling exactly. For example, usls uses Lanczos3 for SmolVLM and Bilinear for SAM and Depth Anything. Browser-dump parity tests are still needed, which is the same conclusion as the earlier note.
- fastembed can replace the embedding node's glue (tokenise, run, pool, normalise). It uses Qdrant's exports of the same base models, so vectors should match transformers.js within tolerance but not bit-for-bit. Reusing LATCH's Xenova files would need fastembed's user-defined model path. I have not verified that.

### Gaps
- I did not verify whether usls's re-hosted SmolVLM, Florence-2 and Depth Anything files are byte-identical to the onnx-community or Xenova files LATCH ships, or only re-exports.
- I did not check fastembed's support for user-supplied ONNX files.

---

## 2. Generation loops: rten-generate, ONNX Runtime GenAI, and whether they run transformers.js exports

### Takeaway
- **rten-generate** is the only maintained Rust generation-loop crate. It drives Optimum-style decoders with KV cache, and rten's Whisper and Qwen2 examples use it. It is tied to the rten runtime, not `ort`.
- **ONNX Runtime GenAI** 0.20.0 (2026-11-14, MIT) has a C/C++ API and prebuilt archives for every LATCH desktop target. It has no Rust crate, official or community. It is driven by `genai_config.json`, which its model builder generates. Running onnx-community/transformers.js exports means hand-writing that config, and nothing documents that this works for Optimum exports.
- **usls** has its own small sampler and KV loops on `ort` for SmolVLM, Florence-2 and Moondream2.

### Cited Findings
- rten-generate 0.28.0: "Utilities to simplify running auto-regressive models with RTen". — [crates.io](https://crates.io/api/v1/crates/rten-generate)
  - The rten whisper example imports `rten_generate::{Generator, GeneratorConfig, GeneratorUtils, Logits}`. — [whisper.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/whisper.rs)
  - qwen2_chat uses `Generator::from_model(&model)` and `generator.append_prompt(...)` on an Optimum-exported Qwen2. — [qwen2_chat.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/qwen2_chat.rs)
- **ONNX Runtime GenAI**:
  - The README says it "implements the generative AI loop for ONNX models, including pre and post processing, inference with ONNX Runtime, logits processing, search and sampling, KV cache management".
  - Supported architectures include Gemma, LFM2/LFM3 (language + vision + speech input), Llama, Mistral, Phi (language + vision), Qwen (language + vision), SmolLM3 and Whisper.
  - "Stable diffusion" is listed under development.
  - APIs: Python, C#, C/C++, Java (Java needs a build from source).
  - Hardware: CPU, CUDA, DirectML, OpenVINO, QNN, WebGPU and others. — [onnxruntime-genai README](https://github.com/microsoft/onnxruntime-genai)
- ORT GenAI v0.20.0 (2026-11-14) release assets include `osx-arm64`, `linux-arm64`, `linux-x64`, `win-x64` and `win-arm64` archives. — [GitHub releases](https://github.com/microsoft/onnxruntime-genai/releases)
- No `onnxruntime-genai` or `ort-genai` crate exists on crates.io (API returned not found). Web search found none either, only `openvino-genai`, which covers Intel's separate runtime. — [crates.io onnxruntime-genai](https://crates.io/api/v1/crates/onnxruntime-genai); [openvino-genai docs.rs](https://docs.rs/openvino-genai)
- GenAI config docs:
  - "`genai_config.json` is generated automatically if the model is generated with the model builder". For your own model you "copy the example below and modify it".
  - "The names and patterns here must match the actual ONNX model graph", for example `"past_key_names": "past_key_values.%d.key"`.
  - The multimodal model types listed are phi3v, phi4mm and gemma3. — [ORT GenAI config reference](https://onnxruntime.ai/docs/genai/reference/config.html)
- usls SmolVLM keeps a `past_key_values` vector and runs up to `max_length` steps with a `LogitsSampler` over `decoder-model-merged.onnx`. — [usls smolvlm/impl.rs](https://github.com/jamjamjon/usls/blob/main/src/models/vlm/smolvlm/impl.rs)

### Inferences
- ORT GenAI on transformers.js exports:
  - The config's name templates match Optimum's `past_key_values.%d.key`, so a hand-written config might drive the plain text decoders (Qwen, Llama, SmolLM2, Gemma).
  - transformers.js's split VLM exports (vision_encoder + embed_tokens + decoder_model_merged) do not fit the documented multimodal types (phi3v/phi4mm/gemma3).
  - The Qwen3.5 contrib-op export is unknown.
  - This is unverified. Test one model before relying on it.
  - Using it also means writing Rust FFI to its C API and linking a second ORT-based library next to `ort`'s. Both need the same ORT version.
- Practical recommendation: write one generic `ort` decoder loop modelled on rten-generate's design (prompt append, KV feed-back, logits processors), plus usls's per-VLM loops. That is less risk than ORT GenAI for the transformers.js file set.

### Gaps
- No primary evidence either way that ORT GenAI loads an onnx-community/transformers.js export with a hand-made config.
- I did not read rten-generate's API docs for which KV-cache input naming conventions it auto-detects.

---

## 3. Janus-Pro text-to-image natively, or a better-supported model

### Takeaway
No native implementation of Janus-Pro image generation exists in Rust, C or C++. llama.cpp and inference.rs, a mistral.rs fork, do Janus understanding only and skip the VQ decoder and generation head. If the node may change model, **stable-diffusion.cpp** is the strongest native option: MIT, ggml, Metal/Vulkan/CUDA, active daily. It covers SD-Turbo/SDXL-Turbo, FLUX.1-schnell, FLUX.2-klein, Z-Image and more, and has Rust bindings in `diffusion-rs`. **candle** has SD-Turbo/SDXL-Turbo, FLUX.1-schnell and Z-Image examples in pure Rust.

### Cited Findings
- The inference.rs issue #590 (open, 2026-10-22) says of Janus Pro: "Understanding only, as in llama.cpp: Llama text…, SigLIP encoder at 384 px…, two-layer GELU aligner MLP. Skip the VQ-VAE, generation embeddings and generation head (llama.cpp drops them); image generation would be a separate follow-up." — [inference.rs #590](https://github.com/christopherthompson81/inference.rs/issues/590)
- inference.rs is described as "Fast, flexible model inference in Rust. Fork of mistral.rs." (MIT). — [GitHub](https://github.com/christopherthompson81/inference.rs)
- GitHub repository searches for "janus-pro rust" and "janus pro onnx" returned no native generation implementation. Web search found only the official Python repo for generation. — [deepseek-ai/Janus](https://github.com/deepseek-ai/janus)
- **stable-diffusion.cpp**:
  - "Diffusion model (SD, Flux, Wan, ...) inference in pure C/C++", "based on ggml… working in the same way as llama.cpp", MIT.
  - Supported image models include SD1.x/SD2.x/SD-Turbo, SDXL/SDXL-Turbo, SD3/3.5, FLUX.1-dev/schnell, FLUX.2-dev/klein, FLUX.3 Image Klein, Qwen Image, Z-Image and Chroma, plus edit models such as FLUX.1-Kontext.
  - Build tags are daily; the latest is master-1278-f5917dd on 2026-12-20. — [sd.cpp README](https://github.com/leejet/stable-diffusion.cpp); [releases](https://github.com/leejet/stable-diffusion.cpp/releases)
- **diffusion-rs** 0.1.20 (crates.io 2026-06-16; repo pushed 2026-11-19), MIT: "Rust bindings to stable-diffusion.cpp". Its feature matrix shows metal working on Mac and vulkan on Windows, Mac and Linux. Its example uses `Preset::SDXLTurbo1_0`. The maintainer says they cannot test some platforms. — [diffusion-rs README](https://github.com/newfla/diffusion-rs); [crates.io](https://crates.io/api/v1/crates/diffusion-rs)
- The candle stable-diffusion example supports v1.5, v2.1, XL 1.0 and Turbo (`--sd-version turbo`; Euler Ancestral scheduler for XL Turbo). candle also has a `flux` example (FLUX.1-schnell link) and a `z_image` example (Z-Image-Turbo, "~24B parameter"). — [candle SD README](https://github.com/huggingface/candle/blob/main/candle-examples/examples/stable-diffusion/README.md); [flux README](https://github.com/huggingface/candle/blob/main/candle-examples/examples/flux/README.md); [z_image README](https://github.com/huggingface/candle/blob/main/candle-examples/examples/z_image/README.md)
- ORT GenAI lists "Stable diffusion" as under development, not supported. — [onnxruntime-genai README](https://github.com/microsoft/onnxruntime-genai)

### Inferences
- Keeping Janus means hand-porting transformers.js's `generate_images`: classifier-free guidance with paired conditional/unconditional batches, 576-step token sampling through `gen_head`, `gen_img_embeds` feed-back and `image_decode`. That is the loop with no prior art. It is a bounded port of one JS function over five ONNX parts, so it is feasible on `ort`, but it carries all the risk.
- Switching the node to SD-Turbo (1 step, 512²) via sd.cpp/diffusion-rs or candle gives a maintained native path with Metal on Mac. It is a model change, so saved flows would need a `migrate()`, and browser/native outputs would differ unless the browser node switches too.
- Licences:
  - sd.cpp and diffusion-rs are MIT and candle is MIT/Apache.
  - SD-Turbo and SDXL-Turbo weights carry Stability's own licence, and FLUX.1-schnell is Apache-2.0.
  - I did not verify any weight licence in this pass.

### Gaps
- No native Janus timings, and no confirmation that the "januspro::t2i" project mentioned on one secondary page exists publicly. I did not cite it.
- Weight licences for SD-Turbo, SDXL-Turbo, FLUX.1-schnell and Z-Image were not checked.
- No Pi 5 timings for sd.cpp were found.

---

## 4. Demucs stem separation and Basic Pitch audio-to-MIDI

### Takeaway
- **Basic Pitch is solved.** basic-pitch-rs 0.2.1 (2026-12-16, Apache-2.0) runs the official `nmp.onnx` unchanged on tract (default, pure Rust) or ort. It ports the windowing, stitching, note decoding (onset peaks, melodia trick, pitch bends) and pretty_midi writing. On its test suite it gives notes identical to the Python Basic Pitch.
- **Demucs is mostly solved.** stem-splitter-core 1.3.0 (2026-12-16, MIT OR Apache-2.0) does the STFT/iSTFT and chunking in Rust around an htdemucs ONNX on `ort`, with CoreML/DirectML/XNNPACK. demucs.cpp (MIT, C++17, ggml/Eigen) is the non-ONNX alternative.

### Cited Findings
- **basic-pitch-rs**:
  - "An unofficial, parity-tested port of Spotify's Basic Pitch".
  - "From the same samples, the 1650 notes of the test suite are identical: frames, times, pitches and pitch bends."
  - "The official model runs on tract and is embedded in the binary… ONNX Runtime is one feature away." The `ort` feature "Links an ONNX Runtime 1.31 that you provide; requires Rust 1.92".
  - "The constant-Q transform and the harmonic stacking are part of the ONNX graph, so the Rust side runs the official, unmodified `nmp.onnx` and ports the rest: the windowing, the stitching of the windows, the note decoding (onset peaks, melodia trick, pitch bends from the contour) and the MIDI writing of pretty_midi."
  - Performance: "60 s of audio … in 0.19 s with tract on 10 threads".
  - Builds for wasm32. MSRV 1.91. — [basic-pitch-rs README](https://github.com/AThevon/basic-pitch-rs); [crates.io](https://crates.io/api/v1/crates/basic-pitch-rs)
- basic-pitch-rs exposes `transcription.decode_notes(&NoteParams{…})`, so notes can be decoded again with other thresholds without re-running the model. It also has a `Backend` trait to "plug in your own runtime". — [basic-pitch-rs README](https://github.com/AThevon/basic-pitch-rs)
- **stem-splitter-core**:
  - "High-performance, pure-Rust audio stem separation library powered by ONNX Runtime", using htdemucs (4 stems) with "CUDA, CoreML, DirectML, oneDNN, and XNNPACK support". Its default model is `htdemucs_ort_v1`, downloaded and SHA-256-verified. — [stem-splitter-core README](https://github.com/gentij/stem-splitter-core); [crates.io](https://crates.io/api/v1/crates/stem-splitter-core)
  - Source has an STFT with a Hann window in `src/core/dsp.rs`.
  - The engine requires the model outputs `output` ("freq domain") and `add_67` ("time domain"), and accepts positional inputs `["input", "x"]`. So STFT and iSTFT sit outside the graph, in Rust. — [dsp.rs](https://github.com/gentij/stem-splitter-core/blob/main/src/core/dsp.rs); [engine.rs](https://github.com/gentij/stem-splitter-core/blob/main/src/core/engine.rs)
  - GitHub reports its licence as NOASSERTION, while crates.io metadata says MIT OR Apache-2.0. — [GitHub API](https://api.github.com/repos/gentij/stem-splitter-core)
- demucs.cpp: "C++17 port of Demucs v3 (hybrid) and v4 (hybrid transformer) models with ggml and Eigen3", MIT, last push 2026-11-06. — [sevagh/demucs.cpp](https://github.com/sevagh/demucs.cpp)
- Other crates: charon-audio 0.1.2 (2026-09-26, MIT/Apache, "Rust music source separation pipeline for ONNX models"), and candle-roformer 1.0.2 (2026-11-16, MIT, vocal/instrumental separation on candle). — [crates.io charon-audio](https://crates.io/api/v1/crates/charon-audio), [candle-roformer](https://crates.io/api/v1/crates/candle-roformer)

### Inferences
- Basic Pitch: depend on `basic-pitch-rs` with the `ort` feature, since LATCH already links ORT 1.31, the same version basic-pitch-rs targets. Alternatively use its default tract backend, which needs no C++. LATCH's browser node uses JS post-processing (basic-pitch-ts lineage), so check the browser's note output against basic-pitch-rs on LATCH's fixtures. Python and TS Basic Pitch may differ in edge cases.
- Demucs: stem-splitter-core's I/O layout (waveform + spectrogram in; freq + time out; Rust STFT) looks like the htdemucs export family LATCH uses. If StemSplitio's graph has the same inputs and outputs, its `dsp.rs`/`engine.rs` chunking and overlap-add can be reused or vendored directly. Its own model is 4-stem only, and the crate hard-codes the `add_67` output name.

### Gaps
- I did not check whether StemSplitio/htdemucs-onnx (LATCH's pinned file) has the `input`/`x` → `output`/`add_67` signature that stem-splitter-core expects.
- I did not find any comparison between Python Basic Pitch and basic-pitch-ts (LATCH's browser lineage).

---

## 5. Segment Anything / SlimSAM, YOLO, DETR and depth in Rust

### Takeaway
- **SAM / SlimSAM**: rten's `segment_anything` example is the closest match. It targets the Hugging Face Optimum SAM export, the format of `Xenova/slimsam-77-uniform`, and names SlimSAM explicitly.
- **usls** has SAM/SAM2/MobileSAM/EdgeSAM/SAM3 with its own exports, and candle has SAM on safetensors.
- **Detection and depth**: usls covers YOLOv5–26, RT-DETR v1/v2/v4, D-FINE and Depth Anything v1–v3. rten covers DETR (Optimum), YOLO and Depth Anything.

### Cited Findings
- rten `segment_anything.rs` says "First export the ONNX model using Hugging Face's Optimum tool: `optimum-cli export onnx --model facebook/sam-vit-base sam-vit-base`" and lists "[SlimSAM](https://huggingface.co/Zigeng/SlimSAM-uniform-50)" among supported models. — [segment_anything.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/segment_anything.rs)
- rten `detr.rs`: "The DETR model can be obtained from Hugging Face using Optimum: `optimum-cli export onnx --model facebook/detr-resnet-50 detr`". — [detr.rs](https://github.com/robertknight/rten/blob/main/crates/rten-examples/src/detr.rs)
- **usls**:
  - The SAM config uses `FitAdaptive` resize, Bilinear filter, mean `[123.5, 116.5, 103.5]` and std `[58.5, 57.0, 57.5]`. Its files are `sam-vit-b-encoder.onnx`/`-decoder.onnx` and the SAM2 hiera variants. Its SamKind enum covers Sam, Sam2, MobileSam, SamHq and EdgeSam, with no SlimSAM. — [usls sam/config.rs](https://github.com/jamjamjon/usls/blob/main/src/models/vision/sam/config.rs); [sam/kind.rs](https://github.com/jamjamjon/usls/blob/main/src/models/vision/sam/kind.rs)
  - Depth Anything v1/v2/v3 config: ImageNet mean/std, Bilinear, dynamic input sizes 378/518/1008. — [usls depth_anything/config.rs](https://github.com/jamjamjon/usls/blob/main/src/models/vision/depth_anything/config.rs)
  - D-FINE is listed as supported for FP32 but not for Q8/Q4F16/BNB4. RT-DETRv2 is supported across precisions. — [usls README](https://github.com/jamjamjon/usls)
- candle examples include `segment-anything`, `depth_anything_v2`, `yolo-v8` (detection and pose) and `dinov2`. — [candle README](https://github.com/huggingface/candle)

### Inferences
- SlimSAM: the Xenova export is Optimum-style (vision encoder + prompt-encoder/mask-decoder), so rten's example shows the exact pre- and post-processing: longest side 1024, pad, point and label tensors, mask upscaling. Port it to `ort`, or run rten for this model. usls's SAM code expects a different export layout.
- DETR/YOLOS/RT-DETR/D-FINE: usls's post-processors are reusable for RT-DETR and D-FINE. rten's DETR example matches the Xenova DETR export lineage. Nothing covers YOLOS specifically.

### Gaps
- I did not run any of these against LATCH's actual files. Opening each `.onnx` and comparing input names with the example code is the cheap check.
- No YOLOS (Xenova/yolos-tiny) implementation was found in usls, rten or candle.

---

## 6. MediaPipe alternatives with matching outputs

### Takeaway
No Rust library reproduces the MediaPipe Tasks outputs (478-point face mesh + 52 blendshapes + transformation matrix, 33 pose landmarks + world landmarks, tracking and smoothing) other than by calling Google's own C API. The earlier conclusion stands: write own bindings over the pinned C API.

Two partial binding crates appeared in 2025–2026 and can be used as references:
- `mediapipe` 0.1.0: face detector and landmarker, MediaPipe 0.10.35.
- `mediapipe_core` 0.3.0 (2026-12-18, Unlicense): a dynamic loader for C API v1.0.0, with native pose landmarker, object detector, gesture recognizer and audio classifier.

usls only runs MediaPipe's selfie segmenter. Reimplementations such as realtime-body-tracking (BlazePose GHUM 3D on burn/CoreML) give world landmarks, but without MediaPipe's graph.

### Cited Findings
- **nikicat/mediapipe-rs**:
  - crates.io `mediapipe` 0.1.0 (2026-07-26), Apache-2.0: "Safe Rust bindings to the Google MediaPipe Tasks C API". Its badge pins MediaPipe 0.10.35, and it covers "Face detection and face landmarks" with a `Transform4x4` for the face matrix.
  - It documents a C-ABI struct-size change ("56 → 72 bytes") handled by `src/sys/compat.rs`. Last push 2026-11-02. — [mediapipe-rs README](https://github.com/nikicat/mediapipe-rs); [crates.io](https://crates.io/api/v1/crates/mediapipe)
- **leptoskit/mediapipe** (`mediapipe_core` 0.3.0, 2026-12-18, Unlicense):
  - "MediaPipe Tasks `v1.0.0` data models…, dynamic native C-API runtime".
  - Feature `native`: "Dynamic `libmediapipe.{so,dylib}` v1.0.0 C-API loader (`NativeRuntime`, `NativePoseLandmarker`, `NativeObjectDetector`, `NativeGestureRecognizer`, `NativeAudioClassifier`) matching `ifiokjr/mediapipe` `native-v1.0.0-1` archives". It "fails closed with `NativeError::RuntimeUnavailable`".
  - It has 0 stars and 11 downloads. — [leptoskit/mediapipe README](https://github.com/leptoskit/mediapipe); [crates.io](https://crates.io/api/v1/crates/mediapipe_core)
- ifiokjr/mediapipe: "MediaPipe Tasks APIs for Dart and Flutter", Apache-2.0, pushed 2026-12-11. Its recent GitHub releases (v0.1.3–v0.1.5) had no attached assets when queried. — [ifiokjr/mediapipe](https://github.com/ifiokjr/mediapipe); [releases](https://github.com/ifiokjr/mediapipe/releases)
- tauri-plugin-mediapipe 1.0.0-rc.1 (2026-12-14, MIT) does "hand landmarks & gesture recognition for Tauri v2 — WASM wiring", meaning it runs the web build in a webview, not natively. — [GitHub](https://github.com/dsjerry/tauri-plugin-mediapipe); [crates.io](https://crates.io/api/v1/crates/tauri-plugin-mediapipe)
- **realtime-body-tracking** 0.2.2 (2026-11-26, MIT OR Apache-2.0):
  - It runs MoveNet MultiPose and "BlazePose GHUM 3D on burn (Metal, Vulkan, DX12, WebGPU, CPU) or Core ML".
  - Its `pose.world(...)` gives "33 BlazePose landmarks in metres, hip-centred… with visibility and image landmarks". Weights are "MediaPipe Pose Landmarker (Apache-2.0)" converted TFLite → ONNX → safetensors.
  - Its own measurements note lite's forward depth shrinks ("reach: elbow 1.1 of true, lite 0.6"). — [realtime-body-tracking README](https://github.com/PartiiGames/realtime-body-tracking); [crates.io](https://crates.io/api/v1/crates/realtime-body-tracking)
- usls lists "MediaPipe Selfie" (image segmenter) as its only MediaPipe model. — [usls README](https://github.com/jamjamjon/usls)
- rust-faces 1.0.0 was last updated 2023-08-11 (face detection only). — [crates.io](https://crates.io/api/v1/crates/rust-faces)
- An Apache-2.0 ONNX conversion of Face Mesh V2 takes a 256×256 crop and outputs 478 (x,y,z) landmarks plus a presence logit. It notes that a separate blendshape model consumes a 146-landmark subset. It is a model file, not a Rust pipeline. — [fernandotonon/QtMeshEditor-facemesh-onnx](https://huggingface.co/fernandotonon/QtMeshEditor-facemesh-onnx)
- Google's guide: Face Landmarker outputs 478 3D landmarks, 52 blendshape scores and transformation matrices. — [MediaPipe Face Landmarker guide](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)

### Inferences
- Use `mediapipe_core`'s native loader and `mediapipe-rs`'s compat layer as reading material for LATCH's own bindings, which also need face, hand, holistic and image segmenter. Both are too young or too narrow to depend on:
  - `mediapipe_core` targets C API v1.0.0, while the earlier note found PyPI at 1.5.0.
  - `mediapipe` targets 0.10.35.
- Reimplementations lose the tracking, ROI feedback and smoothing that make browser and native outputs agree. realtime-body-tracking is a credible pure-Rust BlazePose world-landmark source if a Pi build ever lacks libmediapipe, but it is not output-equivalent.

### Gaps
- I did not find which libmediapipe archives `mediapipe_core` loads ("`ifiokjr/mediapipe` `native-v1.0.0-1`"), or whether they include linux-aarch64. The releases I listed had no assets.
- I found no published accuracy comparison of any MediaPipe reimplementation against the official Tasks output.
- No Rust crate for the 52-blendshape head was found.
