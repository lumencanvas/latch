# Running LATCH's transformers.js / onnxruntime-web models natively from Rust (as of 2026-12-20)

Scope: the native Rust host (wgpu + objc2) on macOS first, then Windows, Linux and Raspberry Pi 4/5 kiosks. Parity target is floats within tolerance, not bit-exact. The desktop app bundles every model.

What LATCH loads today (read from the `rust-rework` worktree, `src/renderer/registry/ai/*` and `src/renderer/services/ai/ai.worker.ts`):
- depth: `onnx-community/depth-anything-v2-small`, `Xenova/depth-anything-small-hf`, `Xenova/dpt-hybrid-midas`
- detection: `Xenova/detr-resnet-50`, `Xenova/yolos-tiny`, `onnx-community/rtdetr_v2_r18vd-ONNX`, `onnx-community/dfine_s_coco-ONNX`; raw YOLO node: `onnx-community/yolov10s|m`, `Xenova/yolov9-onnx`
- segmentation: `Xenova/slimsam-77-uniform`
- captioning / VLA: `HuggingFaceTB/SmolVLM-256M|500M-Instruct`, `onnx-community/LFM2-VL-450M-ONNX`
- classification: `Xenova/vit-base-patch16-224`, `Xenova/resnet-50`, `onnx-community/mobilenetv4_conv_small...`
- embeddings: `Xenova/all-MiniLM-L6-v2`, `Xenova/gte-small`, `Xenova/bge-small-en-v1.5`
- sentiment: `Xenova/distilbert-base-uncased-finetuned-sst-2-english`, `Xenova/bert-base-multilingual-uncased-sentiment`
- text generation: Qwen3/Qwen3.5/Qwen2.5, Gemma 3/4, Llama 3.2, Phi-4-mini, SmolLM2, TinyLlama (all ONNX)
- seq2seq: `Xenova/t5-small`, `Xenova/flan-t5-small|base`
- ASR: `Xenova/whisper-tiny.en`, `onnx-community/whisper-base.en|small.en`, `onnx-community/moonshine-tiny|base-ONNX`
- text-to-image: `onnx-community/Janus-Pro-1B-ONNX`. This is an autoregressive VQ image generator, not a diffusion model, and it needs WebGPU in the browser.
- stems: htdemucs ONNX pinned at `StemSplitio/htdemucs-onnx@d54ed9eb…`. Fast is 166 MB and Best is 316 MB.
- audio to MIDI: Spotify `nmp.onnx`, pinned at commit `fa5997af…`, about 230 KB.

---

## Q1. The `ort` crate (pykeio/ort): version, EPs, linking, size, licence, same .onnx files, gaps

### Takeaway
`ort` 2.0.0-rc.15 (2026-10-19) wraps ONNX Runtime 1.31. It is the only route that runs every LATCH ONNX file unchanged. That includes q4/q4f16 (MatMulNBits), the external `.onnx_data` files, and the new `com.microsoft` contrib ops the Qwen3.5 export uses. Prebuilt static binaries cover macOS arm64 (CoreML), Windows x64/arm64 (DirectML), and Linux x64/aarch64 (CPU). The aarch64 build is the Pi route. No prebuilt XNNPACK build exists, so XNNPACK on a Pi means compiling ONNX Runtime yourself. The crate is still a release candidate, and recent rcs broke the API.

### Cited Findings
- Version: the workspace `Cargo.toml` on `main` is `version = "2.0.0-rc.15"`, with `rust-version = "1.92"` and `license = "MIT OR Apache-2.0"`. — [ort Cargo.toml](https://raw.githubusercontent.com/pykeio/ort/main/Cargo.toml); crates.io shows rc.15 updated 2026-10-19, with no stable 2.0.0 published — [crates.io API](https://crates.io/api/v1/crates/ort)
- rc.15 (19 Oct) ships no new features but "fixes over 30 instances of undefined behavior and several memory leaks". It breaks the API again: `run_async` takes only owned inputs, and `with_external_initializer_file_in_memory` now takes `Arc<[u8]>`. — [ort releases](https://github.com/pykeio/ort/releases)
- rc.14 (12 Oct) targets ONNX Runtime v1.31.0. It is a breaking change: you now build an `Environment` with `ort::init().build()` and pass it to `Session::builder(&env)`, and the docs advise against storing environments or sessions as globals. It also adds aarch64 CUDA builds (Jetson, DGX Spark) and OpenVINO binaries. — [ort releases](https://github.com/pykeio/ort/releases)
- The version map says "v2.0.0+ → ONNX Runtime v1.31.0" and ONNX opset 24. Minor ort releases may bump ORT, and the docs recommend pinning with `~2.0`. — [version-mapping.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/misc/version-mapping.mdx)
- Default features are `std, ndarray, tracing, download-binaries, tls-native, copy-dylibs, api-31`. EP features include `cuda, tensorrt, openvino, onednn, directml, nnapi, coreml, xnnpack, rocm, acl` and others. — [ort Cargo.toml](https://raw.githubusercontent.com/pykeio/ort/main/Cargo.toml)
- Prebuilt binaries: the default behaviour downloads "statically-linked ONNX Runtime binaries built by pyke.io". "All Windows builds come with the DirectML EP enabled. All macOS builds come with the CoreML EP enabled." x86-64 builds require x86-64-v3 (Haswell or later). Linux builds use Clang and depend on `libc++`. The binaries carry GitHub attestation (SLSA provenance) from rc.12 on. — [prebuilt-binaries.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/misc/prebuilt-binaries.mdx)
- The binary list for ORT 1.31.0 (`dist.tsv`) has these targets:
  - `aarch64-apple-darwin`: coreml, and coreml+webgpu
  - `aarch64-pc-windows-msvc`: directml
  - `x86_64-pc-windows-msvc`: directml; webgpu; openvino; cuda13+tensorrt+nvrtx+directml
  - `aarch64-unknown-linux-gnu`: none (CPU), and cuda13+tensorrt+nvrtx
  - `x86_64-unknown-linux-gnu`: none, openvino, webgpu, nvrtx, migraphx, cuda13+tensorrt+nvrtx
  - iOS and Android builds
  - No XNNPACK build and no x86_64 macOS build. — [ort-sys dist.tsv](https://raw.githubusercontent.com/pykeio/ort/main/ort-sys/build/download/dist.tsv)
- Intel macOS support was dropped in rc.11, and the binaries use LZMA2 compression. — [ort releases](https://github.com/pykeio/ort/releases)
- rc.13 made requesting an EP that no prebuilt includes a link-time error, with a `lax-feature-matching` escape hatch. Only CUDA 13 binaries ship. — [ort releases](https://github.com/pykeio/ort/releases)
- rc.10 made all binaries statically linked. CUDA and TensorRT still need EP dylibs, and "DirectML and WebGPU EP ... do require helper dylibs". — [ort releases](https://github.com/pykeio/ort/releases); [execution-providers.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/perf/execution-providers.mdx)
- Linking options: static linking is preferred ("follows de facto Rust practices"). A custom build can be pointed to with `ORT_LIB_PATH`. `load-dynamic` with `ort::init_from(path)` loads the dylib at runtime. Compile-time dynamic linking uses `ORT_PREFER_DYNAMIC_LINK=1` plus an rpath of `@loader_path` or `$ORIGIN`. — [linking.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/setup/linking.mdx)
- EP fallback: EPs register in order, an unsupported op falls back to the next EP and then to CPU, and "ort will silently fail and fall back to executing on the CPU if all execution providers fail to register" unless `.error_on_failure()` is set. CoreML options include `.with_subgraphs()` and `ComputeUnits::CPUAndNeuralEngine`. The WebGPU EP "is experimental and may produce incorrect results/crashes". — [execution-providers.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/perf/execution-providers.mdx)
- CoreML EP limits:
  - MLProgram format needs macOS 12+.
  - `Attention` is not listed as supported.
  - `LayerNormalization` is supported in MLProgram only, and `Gather` in NeuralNetwork only.
  - Gemm/MatMul need a constant B input.
  - Slice parameters must be constant.
  - Dynamic shapes are allowed but "may hurt performance".
  - Compiling a complex model "can take minutes". `ModelCacheDirectory` caches the result, but ORT "does NOT have a mechanism to track model changes".
  - MatMulNBits / q4 is not mentioned at all.
  - [ORT CoreML EP docs](https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html)
- XNNPACK EP: operators it does not support "will be handled by the CPU EP". — [ORT XNNPACK EP docs](https://onnxruntime.ai/docs/execution-providers/Xnnpack-ExecutionProvider.html)
- Alternative backends exist since rc.10: `ort-tract` (0.5.0+0.23) and `ort-candle` (0.6.0+0.11.1), behind `features = ["alternative-backend"]` and `ort::set_api(...)`. Both support only tensor values, and ort-candle supports no string tensors and CPU allocations only. — [tract.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/backends/tract.mdx); [candle.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/backends/candle.mdx); [crates.io](https://crates.io/api/v1/crates/ort-candle)
- transformers.js file conventions: each dtype maps to a filename suffix (`model.onnx` fp32, `model_fp16.onnx`, `model_q4.onnx`, `model_q4f16.onnx`, `_quantized`/int8/uint8/bnb4). Large models use external data (`.onnx_data`, `.onnx_data_1`), flagged in `config.json` under `transformers.js_config.use_external_data_format`. — [transformers.js dtypes guide](https://huggingface.co/docs/transformers.js/en/guides/dtypes); [Llama-3.2 commit enabling external data](https://huggingface.co/onnx-community/Llama-3.2-1B-Instruct-ONNX/commit/098df88023b31a3cb8496b92d611e65dc2397c39)
- Repo layouts measured with the HF tree API:
  - `Qwen3.5-0.8B-ONNX-OPT`: `decoder_model_merged_q4.onnx` (0.6 MB graph) + `.onnx_data` (484 MB); fp32 data is split into `.onnx_data` (1.99 GB) and `.onnx_data_1` (1.02 GB). — [HF tree](https://huggingface.co/api/models/onnx-community/Qwen3.5-0.8B-ONNX-OPT/tree/main/onnx)
  - `Janus-Pro-1B-ONNX`: `language_model_q4f16.onnx` (698 MB) and `language_model.onnx_data` (4.94 GB fp32). — [HF tree](https://huggingface.co/api/models/onnx-community/Janus-Pro-1B-ONNX/tree/main/onnx)
- Op census (I ran `strings` on the file myself): `decoder_model_merged_q4.onnx` of Qwen3.5-0.8B uses `com.microsoft` contrib ops. It has 187 `MatMulNBits`, 18 `LinearAttention`, 18 `CausalConvWithState`, 6 `GroupQueryAttention`, 12 `RotaryEmbedding` and 13 `SimplifiedLayerNormalization`. — [file](https://huggingface.co/onnx-community/Qwen3.5-0.8B-ONNX-OPT/resolve/main/onnx/decoder_model_merged_q4.onnx)

### Inferences
- Same files and same runtime family: onnxruntime-web is ORT compiled to WASM/WebGPU, so native ORT 1.31 on the CPU EP should run the exact `.onnx`/`.onnx_data` files transformers.js uses. Native CPU kernels (MLAS) and web WASM kernels differ in SIMD reduction order, so expect tolerance-level differences, not bit-exact ones. Pin the ORT version, because LATCH's browser ORT version determines which contrib ops (`LinearAttention`, `CausalConvWithState`) exist. These look recent, so an older native ORT may reject Qwen3.5.
- Parity risk on CoreML: CoreML may run in fp16 on the GPU or ANE and drop unsupported nodes to CPU, which costs both parity and speed. For parity runs, use the CPU EP as the reference and treat CoreML as an opt-in fast path per model, validated against CPU with a tolerance.
- q4 (MatMulNBits) likely stays on CPU under CoreML. The docs do not list it, so assume LLM decoders run on the CPU EP (MLAS has NEON/AMX-friendly int4 kernels). Measure before promising GPU speed.
- The WebGPU EP is the only GPU path for q4 transformers on macOS and Linux (macOS has coreml+webgpu binaries). It is labelled experimental, so prefer CPU for correctness.
- Raspberry Pi: use the `aarch64-unknown-linux-gnu` CPU build. Pi OS 64-bit is glibc, but the prebuilt depends on `libc++`, so check that the kiosk image ships `libc++1` or link it statically. XNNPACK needs your own ORT build (`ORT_LIB_PATH`), and it is unclear whether it beats MLAS on Cortex-A76.
- API churn: pin `=2.0.0-rc.15` and wrap `ort` behind a thin LATCH trait. rc.14 and rc.15 both broke the API within one week.
- Licence is clean: ort is MIT/Apache-2.0 and ONNX Runtime is MIT.

### Gaps
- Exact final binary size added by the static ORT 1.31 + CoreML lib (the CDN HEAD request didn't return Content-Length). Measure with `cargo bloat` after linking. Earlier ORT builds were tens of MB, but I found no current figure.
- No primary source on CoreML EP support for MatMulNBits / GroupQueryAttention / LinearAttention in ORT 1.31.
- The ort.pyke.io docs site returned 403. The EP and platform "widgets" are JS components whose data I didn't extract, so the EP matrix above comes from `dist.tsv`.
- Pi 5 ORT CPU vs XNNPACK latency numbers: none found. Arm's ExecuTorch+XNNPACK Pi 5 figures exist but are a different runtime ([example](https://developer.arm.com/ai/models/hugging-face/Arm/convnext-int8-xnnpack-executorch-raspberrypi5/convnext-int8-pte)).

---

## Q2. Pure-Rust alternatives: tract, candle, burn, wonnx (and rten)

### Takeaway
No pure-Rust engine loads the whole LATCH ONNX catalogue unchanged.
- **rten** and **tract** come closest. Both load ONNX and both implement `MatMulNBits`, and rten ships worked examples for most LATCH vision and audio families. Both are CPU-first; tract also has Metal and CUDA.
- **candle** runs many of the same model families from **safetensors** with hand-written Rust model code (Metal/CUDA/CPU). That means a different weight file and a full re-implementation per model.
- **burn-onnx** generates Rust code from ONNX at build time.
- **wonnx** is dead (last release 2023).

### Cited Findings
- **tract** 0.23.12 (updated 2026-12-18). It is MIT/Apache-2.0 and loads "ONNX and NNEF models". Runtimes: CPU (x86, ARMv6/7/8, SVE, "hand-rolled SIMD"), Apple Metal (`tract-metal`), NVIDIA CUDA, and WASM. It is "used in production at Sonos for wake-word and streaming speech-recognition". Examples include `causal_llm`, Parakeet/Nemotron streaming ASR, stable-diffusion / SD3 / SDXL, and YOLOv8 face detection. Nightly benchmarks run on Cortex-A7 to A55 boards. — [tract README](https://raw.githubusercontent.com/sonos/tract/main/README.md); [crates.io](https://crates.io/api/v1/crates/tract-onnx)
- tract implements ONNX `MatMulNBits` (`onnx/src/ops/nn/mat_mul_nbits.rs`) and has q4_0 block-quant kernels. — [tract repo](https://github.com/sonos/tract/blob/main/onnx/src/ops/nn/mat_mul_nbits.rs) (found via GitHub code search)
- **rten** 0.28.0 (2026-11-08), "End-to-end Rust", CPU only (AVX2, AVX-512, NEON, WASM SIMD). It supports "most standard ONNX operators" plus some ORT contrib ops "on an as-needed basis". Weights: f32 and int8. f16 is "partially supported — weights are upconverted to f32". — [rten README](https://raw.githubusercontent.com/robertknight/rten/main/README.md)
- rten has MatMulNBits (`crates/rten/src/ops/matmul/contrib.rs`) and GroupQueryAttention in shape inference. — [rten repo](https://github.com/robertknight/rten) (GitHub code search)
- rten examples cover depth_anything, detr, distilvit (captioning), segment_anything, yolo, rmbg, trocr, clip, imagenet, jina_similarity (embeddings), qwen2_chat, llama, gpt2, whisper, wav2vec2, silero, kokoro and piper. — [rten-examples README](https://raw.githubusercontent.com/robertknight/rten/main/crates/rten-examples/README.md)
- **candle** 0.11.1 (2026-10-31). Backends: CPU (MKL / Accelerate), CUDA and WASM; a `candle-metal-kernels` crate is in the repo. — [candle README](https://github.com/huggingface/candle); [crates.io](https://crates.io/api/v1/crates/candle-core)
- The candle example list includes depth_anything_v2, segment-anything, yolo-v8, yolo-v3, blip, moondream, llava, paligemma, pixtral, whisper, whisper-microphone, qwen, quantized-qwen3, quantized-qwen2-instruct, gemma, gemma4, lfm2, smollm3, t5, quantized-t5, marian-mt, bert, distilbert, gte-qwen, dinov2, vit, mobilenetv4, segformer, stable-diffusion, stable-diffusion-3, flux, wuerstchen, musicgen, encodec, silero-vad and voxtral. It has **no DETR, no Demucs and no Janus**. — [candle examples dir](https://github.com/huggingface/candle/tree/main/candle-examples/examples)
- `candle-onnx` exists ("ONNX model evaluation"). GitHub code search finds no `MatMulNBits` in the candle repo. — [candle README](https://github.com/huggingface/candle); code search on huggingface/candle
- **burn** 0.22.1 stable, 0.23.0-pre.3 (2026-11-30). `burn-onnx` "reads an ONNX model ... and writes it out as plain Burn code" with "no ONNX runtime to ship". Backends: CPU, CUDA, Metal, Vulkan, WebGPU, WASM and no_std. It handles opsets 1–24 and graphs "as large as the 28,000-node Stable Diffusion XL UNet". `com.microsoft` ops "can be implemented with your own Rust". — [burn-onnx README](https://raw.githubusercontent.com/tracel-ai/burn-onnx/main/README.md); [crates.io](https://crates.io/api/v1/crates/burn)
- GitHub code search finds no `MatMulNBits` in tracel-ai/burn-onnx. — code search
- **wonnx** 0.5.1, last updated 2023-09-30. — [crates.io](https://crates.io/api/v1/crates/wonnx)
- `demucs-rs` is a native HTDemucs v4 implementation on Burn, with demucs.cpp as its reference. — [demucs-rs](https://github.com/nikhilunni/demucs-rs)
- `beat-this` (a Rust port of a JKU beat model) has both rten and ort backends and reports identical beat timestamps on each. That is a precedent for dual-backend Rust audio ports. — [beat-this on docs.rs](https://docs.rs/crate/beat-this/1.0.0)

### Inferences
- Weight formats:
  - tract, rten and burn-onnx consume the same ONNX exports.
  - rten upcasts f16 to f32, so q4f16 files gain memory, and q4 needs MatMulNBits, which rten has.
  - candle wants safetensors from the original HF repos (or GGUF). That is a second weight set to bundle and a model re-implementation to keep at parity with transformers.js.
- Contrib ops: transformers.js decoders (GQA, RotaryEmbedding, SimplifiedLayerNorm, LinearAttention, CausalConvWithState) are where pure-Rust engines will fail first. Vision encoders (Depth Anything, DETR, SlimSAM, ViT, YOLO) and BERT-class encoders mostly use standard ops, so tract or rten is a realistic fallback for them.
- burn-onnx's codegen means a compile-time model list: each bundled model becomes Rust code. That fits "desktop bundles every model" but makes the build heavy.
- Speed: I found no head-to-head numbers. ORT is generally the performance reference on CPU. candle and tract Metal are the GPU options on Mac without CoreML.

### Gaps
- No current benchmark comparing ort, tract, rten and candle on the same LATCH model. tract publishes a nightly bench page ([sonos.github.io/tract/bench](https://sonos.github.io/tract/bench/)) that I didn't open.
- No verified op-coverage check of each LATCH model on tract or rten. Running `rten model.onnx` (rten-cli) or `tract model.onnx dump` per model is the cheap test.

---

## Q3. Tokenizers, preprocessing, Whisper features, generation loops

### Takeaway
Use the HF `tokenizers` crate with the repo's `tokenizer.json`. Note that 1.0.0 shipped 2026-12-15 with an API split and ~99.99% id parity with 0.23, so pin it and test. Processors and generation do not exist off the shelf for an ONNX-on-ort stack. LATCH must port transformers.js's image processors, Whisper log-mel, and the generate loop with KV cache, or switch per model to llama.cpp / candle / mistral.rs, which bring their own.

### Cited Findings
- `tokenizers` 1.0.0 on crates.io, updated 2026-12-15. — [crates.io](https://crates.io/api/v1/crates/tokenizers)
- What secondary coverage says about 1.0 (I did not find the official post):
  - The encoding path was rewritten, "up to 50x faster than 0.23", with the same token ids as 0.23 "in 99.99% of encodes".
  - The config object is now separate from an immutable compiled encoder, so old `.encode()` call sites break.
  - The training API, windowing and token byte offsets are missing for now.
  - Transformers still uses 0.23.
  - [letsdatascience](https://letsdatascience.com/news/hugging-face-releases-tokenizers-100-with-up-to-50x-speedup-3449475f); [ai-tldr](https://ai-tldr.dev/releases/huggingface-tokenizers-1-0/); [tilnote](https://tilnote.io/pages/6b23b473d86d0772f84d5b56)
- candle has a `gguf-tokenizer.rs` example and full Whisper examples (including microphone input), which means a Rust log-mel and decode loop already exists there. — [candle examples dir](https://github.com/huggingface/candle/tree/main/candle-examples/examples)
- rten's whisper, qwen2_chat and llama examples drive ONNX exports from Rust, so they are reference Rust generate loops over Optimum-style ONNX decoders. — [rten-examples README](https://raw.githubusercontent.com/robertknight/rten/main/crates/rten-examples/README.md)
- **llama-cpp-2** 0.1.161 (2026-11-03), MIT/Apache-2.0. Features: `metal, cuda, vulkan, webgpu, opencl, rocm, mkl, openmp, dynamic-backends, static-stdcxx, mtmd` (multimodal), `llguidance`, `sampler`. — [crates.io](https://crates.io/api/v1/crates/llama-cpp-2/0.1.161)
- **mistral.rs**: crates.io `mistralrs` 0.8.1 (2026-04-02), MIT, features `metal, accelerate, cuda, flash-attn, mkl`. The git README is ahead of that: it mentions v0.9.5, paged attention by default on Metal, GGUF 2–8 bit / GPTQ / AWQ, ISQ, and "Text, vision, video, and audio, speech generation, image generation, and embeddings in one engine". — [crates.io](https://crates.io/api/v1/crates/mistralrs/0.8.1); [mistral.rs README](https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md)
- candle quantized LLM examples include quantized-qwen3, quantized-qwen2-instruct, quantized-lfm2 and quantized-gemma. — [candle examples dir](https://github.com/huggingface/candle/tree/main/candle-examples/examples)

### Inferences
- Tokenizer parity: transformers.js reads the same `tokenizer.json`. With 1.0's 99.99% figure, keep 0.23.x until 1.0 is validated on LATCH's model set, and diff encoded ids on a corpus in CI.
- Chat templates: transformers.js renders Jinja `chat_template`. Rust needs `minijinja` or similar, which llama.cpp and mistral.rs handle internally.
- Image preprocessing (resize mode, rescale, mean/std, padding, SAM's longest-side 1024 + pad, DETR's shortest-edge 800) must be ported per processor from `preprocessor_config.json`. Interpolation differences are the main float-tolerance risk. Use the same bilinear/bicubic definition as transformers.js, not `image`-crate defaults, and test against browser dumps.
- Whisper log-mel: port transformers.js's feature extractor (80 or 128 mel bins, n_fft 400, hop 160). The mel filter bank is in `preprocessor_config.json`, or computed the same way. candle's `whisper/audio.rs` is a Rust reference.
- LLM generation, two choices:
  - (a) ORT + a hand-written loop: past_key_values feeds, `position_ids`, sampling and logits processors copied from transformers.js. This gives the closest parity and the same files.
  - (b) llama.cpp with GGUF. It is the fastest and most mature on Metal, CPU and Pi, and it is "measured not bit-exact" anyway, but it uses different weights (GGUF quantisation differs from ORT q4) and so gives a different output distribution.
- For text generation, decode quality matters more than float parity, so (b) is defensible. LATCH already has HTTP LLM endpoints natively, and a llama.cpp server-less engine is the natural local addition.

### Gaps
- No official HF tokenizers 1.0 release notes were fetched, so the details are from third-party summaries.
- No published, maintained Rust port of transformers.js's processors or generation utilities. I searched for Janus specifically and found none.

---

## Q4. Text-to-image natively (LATCH uses Janus-Pro-1B, not diffusion)

### Takeaway
LATCH's text-to-image node is Janus-Pro-1B ONNX, an autoregressive model that generates 576 image tokens and then runs a VQ decoder. No Rust or C++ implementation exists. The only native route is ort plus a hand-port of transformers.js's `generate_images` loop across the model's ONNX parts. Native diffusion (SD-Turbo / SDXL-Turbo) is mature in candle, tract and ORT, but it would be a different model. On a Pi, either one is minutes per image at best.

### Cited Findings
- `onnx-community/Janus-Pro-1B-ONNX` is "made for compatibility with Transformers.js", and its documented generation example is JS (`model.generate_images`). No Rust or C++ native path was found. — [model card](https://huggingface.co/onnx-community/Janus-Pro-1B-ONNX)
- The Janus ONNX parts are `embed_tokens`, `language_model`, `gen_head`, `gen_img_embeds` and `image_decode`, each in fp32/fp16/q4/q4f16/int8/bnb4 variants. Example sizes: language_model_q4f16 698 MB, image_decode_fp16 85 MB, embed_tokens_q4f16 419 MB, gen_head_q4f16 21 MB. — [HF tree](https://huggingface.co/api/models/onnx-community/Janus-Pro-1B-ONNX/tree/main/onnx)
- LATCH note: a second Janus-Pro (2.4 GB) beside the first caused `std::bad_alloc` in the browser, so LATCH shares one Janus load across tasks. — `src/renderer/services/ai/modelCache.ts` (LATCH repo)
- candle has stable-diffusion (v1.5, 2.1, XL, Turbo per README), stable-diffusion-3, flux, wuerstchen and z_image examples. — [candle README](https://github.com/huggingface/candle); [candle examples dir](https://github.com/huggingface/candle/tree/main/candle-examples/examples)
- tract ships stable-diffusion, stable-diffusion-3 and stable-diffusion-xl examples. — [tract README](https://raw.githubusercontent.com/sonos/tract/main/README.md)
- burn-onnx compiles the "28,000-node Stable Diffusion XL UNet". — [burn-onnx README](https://raw.githubusercontent.com/tracel-ai/burn-onnx/main/README.md)
- ORT and Olive have an official SD-Turbo / SDXL-Turbo ONNX path. — [HF blog: SD Turbo with ORT](https://Huggingface.co/blog/sdxl_ort_inference); [onnxruntime/sdxl-turbo](https://huggingface.co/onnxruntime/sdxl-turbo)
- mistral.rs README lists image generation among its modalities. — [mistral.rs README](https://raw.githubusercontent.com/EricLBuehler/mistral.rs/master/README.md)
- Pi evidence: OnnxStream (C++) runs SDXL Turbo in under 300 MB RAM. A Pi Zero 2 took 29 minutes for one step. I found no Pi 5 figure. — [OnnxStream](https://github.com/vitoplantamura/OnnxStream/); [AeroX2 SDXL-Turbo for OnnxStream](https://huggingface.co/AeroX2/stable-diffusion-xl-turbo-1.0-onnxstream)

### Inferences
- Mac: Janus via ort is feasible. In the browser it takes ~30 s on an M1 with WebGPU (per the node's help text). On ORT CPU with q4 or q4f16, expect the same order or slower, because 576 sequential decode steps are memory-bound. The CoreML EP is unlikely to accelerate the q4 decoder (see Q1). Keep the existing "needs GPU" gating and measure.
- Pi 5 (4–8 GB RAM): Janus-Pro-1B q4 is ~1.3 GB of parts, so it may fit in 8 GB, but 576 autoregressive steps on 4×A76 cores will be very slow (likely many minutes). Treat it as unsupported on Pi kiosks, or route it to a remote endpoint. This is an inference with no measured Pi data.
- If parity with the browser is not required for this node, SD-Turbo (1 step, 512²) via candle (Metal) or ORT is the fastest native option on a Mac. It is a model change, not a port.

### Gaps
- No measured native Janus timings anywhere. Janus-Pro licence terms (DeepSeek model licence) weren't checked here and matter for bundling.
- No Pi 5 SD-Turbo timing found.

---

## Q5. Whisper natively (and Moonshine)

### Takeaway
Two good options:
- **ort with the same onnx-community Whisper/Moonshine exports.** It gives parity and reuses the files, but you must port log-mel, the decoder loop and timestamps.
- **whisper-rs** (whisper.cpp; Metal, CoreML encoder, CUDA, Vulkan). It is the most mature and fastest native Whisper, but it uses ggml weights and gives somewhat different decodes.

candle Whisper is a third, pure-Rust option. For live streaming, use whisper.cpp with VAD chunking, or move to a streaming-native model (tract's Nemotron/Parakeet). Moonshine runs only on the ONNX route.

### Cited Findings
- whisper-rs 0.16.0 (2026-03-12). It is "Rust bindings for whisper.cpp", the repo moved to Codeberg, and the licence is Unlicense. Features: `coreml, cuda, hipblas, intel-sycl, metal, openblas, openmp, vulkan`. — [crates.io](https://crates.io/api/v1/crates/whisper-rs/0.16.0); [whisper-rs on Codeberg](https://codeberg.org/tazz4843/whisper-rs)
- The whisper-rs API takes 16 kHz mono f32 samples via `state.full(params, &audio)`. — [whisper-rs README](https://codeberg.org/tazz4843/whisper-rs/raw/branch/master/README.md)
- With CoreML enabled on macOS, the whisp crate (built on whisper-rs) downloads a CoreML encoder that must be present before the model loads. — [whisp on docs.rs](https://docs.rs/crate/whisp/latest/source/src/transcribe/local.rs)
- Streaming wrappers exist on top of whisper.cpp:
  - yamabiko-whisper builds streaming on whisper-rs with metal and coreml features. — [yamabiko-whisper](https://docs.rs/yamabiko-whisper)
  - whisper-cpp-plus does VAD-driven PCM streaming. It is a separate binding, pinned to whisper.cpp v1.8.3 on a fork. — [whisper-cpp-plus](https://docs.rs/crate/whisper-cpp-plus/latest)
  - transcribe-rs wraps whisper.cpp (Metal, Vulkan, CUDA) plus ONNX engines. — [transcribe-rs](https://docs.rs/crate/transcribe-rs)
- candle has `whisper` and `whisper-microphone` examples. — [candle examples dir](https://github.com/huggingface/candle/tree/main/candle-examples/examples)
- rten has a whisper example on ONNX exports. — [rten-examples README](https://raw.githubusercontent.com/robertknight/rten/main/crates/rten-examples/README.md)
- tract has streaming ASR via "pulsification" (nemo-parakeet-asr, nemo-nemotron-streaming-asr). — [tract README](https://raw.githubusercontent.com/sonos/tract/main/README.md)
- The `onnx-community/whisper-base.en` exports are split encoder / decoder / decoder_with_past / decoder_model_merged. Examples: encoder_q4 18.8 MB, decoder_model_merged_q4 124 MB, fp16 merged decoder 105 MB. — [HF tree](https://huggingface.co/api/models/onnx-community/whisper-base.en/tree/main/onnx)

### Inferences
- Recommendation: ort with the same exports for the parity build. They are small, encoder-heavy, and CPU is fine even on a Pi 5 for tiny/base. whisper-rs (Metal) is the "fast mode" if large or turbo models are added later. whisper.cpp is MIT and whisper-rs is Unlicense, so both are MIT-compatible.
- Streaming: Whisper is a 30 s window model in every runtime, so "streaming" means VAD plus overlapping windows. LATCH can share Silero VAD (an ONNX model, runnable in ort or rten).

### Gaps
- No primary 2026 benchmark comparing whisper.cpp vs ORT Whisper on Apple Silicon or a Pi 5.

---

## Q6. Demucs stem separation and Basic Pitch natively

### Takeaway
Both nodes already use ONNX files, so ort runs them unchanged.
- **htdemucs** from StemSplitio has STFT/iSTFT handled outside or inside the graph. The export notes say ONNX's lack of complex tensors is the blocker that had to be patched. Pure-Rust alternatives exist (demucs-rs on Burn, stem-splitter-core on ORT).
- **basic-pitch** `nmp.onnx` is tiny, so ort or rten is trivial. The work is porting the note-creation post-processing, and no Rust crate does it yet.

### Cited Findings
- `demucs-onnx` (Python) exports HT-Demucs to ONNX by patching the earlier blockers, and parity-checks against PyTorch fp32. It covers 4-stem, 6-stem and fine-tuned per-stem exports. — [demucs-onnx on PyPI](https://pypi.org/project/demucs-onnx/)
- Mixxx GSoC 2025 found that ONNX's lack of complex tensors makes the STFT/iSTFT stages hard to export. — [Mixxx GSoC 2025 post](https://mixxx.org/news/2025-10-27-gsoc2025-demucs-to-onnx-dhunstack/)
- stem-splitter-core 1.2.0 is "a Rust library for splitting audio tracks into isolated stems using ONNX Runtime" (4 stems, 44.1 kHz). — [stem-splitter-core](https://docs.rs/crate/stem-splitter-core/1.2.0)
- demucs-rs is a native Rust HTDemucs v4 on Burn, with demucs.cpp as the reference. — [demucs-rs](https://github.com/nikhilunni/demucs-rs)
- A StemSplitio fine-tuned HTDemucs ONNX family is on HF. — [StemSplitio drums ONNX](https://huggingface.co/StemSplitio/htdemucs-ft-drums-onnx)
- LATCH pins `StemSplitio/htdemucs-onnx@d54ed9eb…` (Fast 166 MB, Best 316 MB) and runs it on ORT (WebGPU, else WASM). — `src/renderer/services/ai/ai.worker.ts:463`, `src/renderer/registry/audio/stem-split/node.ts` (LATCH repo)
- basic-pitch `nmp.onnx` is the file the upstream package ships, with SHA-256 `2c3c1d14…0a0ec`. GGUF and LiteRT conversions exist. basicpitch.cpp is a C++20 ORT implementation. — [daserge/basic-pitch-onnx](https://huggingface.co/daserge/basic-pitch-onnx); [cstr/basic-pitch-GGUF](https://huggingface.co/cstr/basic-pitch-GGUF); [basicpitch.cpp listing](https://awesome.ecosyste.ms/projects/github.com%2Fsevagh%2Fbasicpitch.cpp)
- No Rust Basic Pitch port was found. — search result summary ([spotify/basic-pitch](https://github.com/spotify/basic-pitch))
- LATCH pins nmp.onnx at spotify commit `fa5997af…` (~230 KB). — `src/renderer/services/ai/ai.worker.ts:538` (LATCH repo)

### Inferences
- Demucs on ort: run CPU on Mac and Pi first. htdemucs on a Pi 5 is feasible but slow (offline jobs, not live). Whatever STFT the browser worker computes in JS must be ported bit-for-bit in Rust, using `rustfft` or `realfft`, for tolerance parity. Check the StemSplitio graph's inputs to see whether the STFT is in-graph.
- Basic Pitch: ort (or rten for a no-C++ Pi build). Port LATCH's existing JS post-processing (onset/frame thresholds, note tracking, MIDI writing) as a pure function and test against browser outputs.
- demucs.cpp: no current repo or status was fetched. demucs-rs or stem-splitter-core show the alternatives if ORT is ever dropped.

### Gaps
- Licence of the StemSplitio weights: LATCH's comment says "MIT weights". I didn't verify it from the HF card.
- Current demucs.cpp status was not fetched.
- Basic Pitch licence (believed Apache-2.0) was not confirmed from the repo in this pass.

---

## Q7. Bundling, sizes, signing

### Takeaway
The bundle is dominated by model weights, not runtimes. One q4 LLM is ~0.5–1 GB and Janus is ~1.3 GB+, while all the vision, audio and text encoders together are a few hundred MB. Ship models as plain data files in `Contents/Resources`, with signed and hardened native code. Static ORT avoids dylib signing except for EP helper dylibs. Use CoreML's `ModelCacheDirectory` in a per-app cache, keyed by model hash.

### Cited Findings
- Measured sizes from the HF tree API:
  - depth-anything-v2-small: fp32 99 MB, fp16 50 MB, q4f16 19 MB
  - slimsam-77-uniform: vision 23 MB + decoder 17 MB in fp32 (quantized 9 + 5 MB)
  - detr-resnet-50: fp32 167 MB, quantized 43 MB
  - SmolVLM-256M: decoder q4 87 MB + vision q4 64 MB + embed 28–114 MB
  - Qwen3.5-0.8B: q4 decoder 484 MB + embed q4 163 MB + vision q4 68 MB
  - Janus-Pro-1B q4f16: language model 698 MB + embed 419 MB + decode 85 MB + head 21 MB
  - whisper-base.en q4: encoder 19 MB + merged decoder 124 MB
  - [depth](https://huggingface.co/api/models/onnx-community/depth-anything-v2-small/tree/main/onnx); [slimsam](https://huggingface.co/api/models/Xenova/slimsam-77-uniform/tree/main/onnx); [detr](https://huggingface.co/api/models/Xenova/detr-resnet-50/tree/main/onnx); [SmolVLM](https://huggingface.co/api/models/HuggingFaceTB/SmolVLM-256M-Instruct/tree/main/onnx); [Qwen3.5](https://huggingface.co/api/models/onnx-community/Qwen3.5-0.8B-ONNX-OPT/tree/main/onnx); [Janus](https://huggingface.co/api/models/onnx-community/Janus-Pro-1B-ONNX/tree/main/onnx); [whisper](https://huggingface.co/api/models/onnx-community/whisper-base.en/tree/main/onnx)
- ORT can load external initializers from memory (`with_external_initializer_file_in_memory` takes `Arc<[u8]>` since rc.15), and ort-candle supports `with_external_initializer`. — [ort releases](https://github.com/pykeio/ort/releases); [candle.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/backends/candle.mdx)
- CoreML compiled-model cache: compiling a complex model "can take minutes" without the cache. The cache key is the model's `CACHE_KEY` metadata, then the path hash, then the graph hash. There is no invalidation. — [ORT CoreML EP docs](https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html)
- Signing: notarization requires the hardened runtime on executables, and bundled dylibs need signing (`--options runtime --timestamp`), inside-out. Some bundled dylibs failed under the hardened runtime until an entitlement such as `allow-unsigned-executable-memory` was added. — [Apple forums 679044](https://developer.apple.com/forums/thread/679044); [Apple forums 656303](https://developer.apple.com/forums/thread/656303); [Apple forums 128166 (signing guidance pointer)](https://developer.apple.com/forums/thread/128166)
- ort's statically linked prebuilts on macOS include CoreML. CUDA, TensorRT, DirectML and WebGPU need EP or helper dylibs at runtime. — [prebuilt-binaries.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/misc/prebuilt-binaries.mdx); [execution-providers.mdx](https://raw.githubusercontent.com/pykeio/ort/main/docs/content/perf/execution-providers.mdx)
- whisper.cpp and llama.cpp are built from source by their -sys crates. llama-cpp-2 has `static-stdcxx` and `dynamic-backends` options. — [llama-cpp-2 features](https://crates.io/api/v1/crates/llama-cpp-2/0.1.161)

### Inferences
- On macOS, statically link ORT, whisper.cpp and llama.cpp into the main binary. Then there are no extra Mach-O files to sign, and models are data, which notarization doesn't scan as code. Avoid the WebGPU EP build on Mac unless needed, because it adds helper dylibs.
- Ship one dtype per model per platform, not every variant: q4f16 or fp16 for GPU EPs, q4 or int8 for CPU and Pi. That keeps the bundle to a few GB.
- Lazy-unpack pattern: ship compressed (zstd) model packs and unpack on first use into `~/Library/Application Support/LATCH/models/<sha>`. Alternatively, mmap uncompressed files directly from the read-only bundle. ORT can mmap external data. Not verified for ort; it is ORT's default external-data path behaviour.
- Pi kiosks: build per-kiosk model subsets (no Janus, no 2B LLMs). On a 4 GB Pi 4, treat anything over ~1 GB resident as out of scope.

### Gaps
- No primary source on how mainstream native ML apps (e.g., MacWhisper, LM Studio) lay out bundled models. Not researched.
- No confirmation from ort docs that external data is memory-mapped on desktop.

---

## Q8. Per-node recommendation, and what is genuinely impossible natively

### Takeaway
Default every node to **ort 2.0 (ORT 1.31), CPU EP for parity, CoreML / DirectML as a validated opt-in**, reusing the exact transformers.js ONNX files. Make exceptions where native ecosystems are clearly better: Whisper (optionally whisper-rs) and local LLMs (optionally llama.cpp / GGUF). Nothing on the list is impossible natively. The real blockers are engineering ones: there is no Rust port of transformers.js processors and generation loops (Janus especially), and CoreML/q4 acceleration gaps make GPU-speed parity with WebGPU unproven. Pi-class hardware cannot practically run Janus text-to-image or 1B+ LLMs interactively.

### Cited Findings
- ort runs the ORT contrib ops that transformers.js exports use. Pure-Rust engines lack some of them: candle-onnx and burn-onnx have no MatMulNBits, while tract and rten do. — see Q1/Q2 sources ([tract mat_mul_nbits.rs](https://github.com/sonos/tract/blob/main/onnx/src/ops/nn/mat_mul_nbits.rs); [rten](https://github.com/robertknight/rten))
- The Qwen3.5 ONNX export uses `LinearAttention` and `CausalConvWithState`, contrib ops only ORT implements among the runtimes surveyed. — [file](https://huggingface.co/onnx-community/Qwen3.5-0.8B-ONNX-OPT/resolve/main/onnx/decoder_model_merged_q4.onnx) (my `strings` census)
- Janus has no native implementation outside the transformers.js JS path. — [model card](https://huggingface.co/onnx-community/Janus-Pro-1B-ONNX)
- Worked Rust examples by family (all reusable as references):

| Model family | rten | candle |
|---|---|---|
| depth / Depth Anything | yes | yes (depth_anything_v2) |
| DETR | yes | no |
| YOLO | yes | yes (v3, v8) |
| SAM | yes | yes |
| captioning | yes (distilvit) | yes (blip, moondream) |
| embeddings | yes (jina) | yes (bert, gte-qwen) |
| Whisper | yes | yes |
| Qwen | yes (qwen2) | yes (qwen, quantized-qwen3) |
| T5 / Marian | no | yes |

[rten-examples](https://raw.githubusercontent.com/robertknight/rten/main/crates/rten-examples/README.md); [candle examples](https://github.com/huggingface/candle/tree/main/candle-examples/examples)

### Inferences

Per-node plan. "Port" means the pre and post work is Rust code to write. Parity is tested against browser dumps with a float tolerance.

| Node | Route | Port work | Mac | Pi 4/5 |
|---|---|---|---|---|
| depth-estimation (DA-v2-small, DPT) | ort, same `model_*.onnx` | resize/normalize; output upsample | CPU or CoreML (all standard ops, good CoreML candidate) | q4/int8 CPU, a few FPS at low res (unmeasured) |
| object-detection (DETR, YOLOS, RT-DETRv2, D-FINE) | ort | DETR processor (shortest-edge 800), box decode | CPU or CoreML | DETR-R50 is heavy; prefer D-FINE-S / RT-DETR-r18 |
| object-detection-yolo / -live | ort, same yolov10 / yolov9 files | letterbox, NMS for v8/v9 (v10 is NMS-free) | CoreML EP, the best fit for per-frame live use | yolov10n/s int8 on CPU is the realistic live option |
| segment-anything / segment-everything (SlimSAM) | ort, both parts | SAM resize to 1024 + pad, point grid, mask post-processing, NMS for "everything" | fine; "everything" = one encoder run + N decoder runs | encoder slow but OK as a one-shot (rten / tract fallback possible) |
| image-classification (ViT, ResNet, MobileNetV4) | ort | standard preprocessing | trivial | trivial on any engine |
| feature-extraction (MiniLM, gte, bge) | ort + `tokenizers` | mean-pool + normalize | trivial | trivial |
| sentiment-analysis (DistilBERT SST-2, BERT multilingual) | ort + `tokenizers` | softmax, label map | trivial | trivial |
| text-transformation (T5, Flan-T5) | ort encoder + decoder_with_past | Rust seq2seq greedy/beam loop | candle t5 is the alternative if writing the loop is too costly | fine |
| image-captioning, vla (SmolVLM, LFM2-VL) | ort (vision_encoder + embed_tokens + decoder_model_merged) | Idefics3 image splitting + chat template + KV loop | highest-effort ONNX port; llama.cpp `mtmd` (SmolVLM GGUF) is the pragmatic alternative, with different weights | 256M only, slow |
| text-generation (Qwen3/3.5, Gemma, Llama 3.2, Phi-4-mini, SmolLM2) | (a) ort + own loop for parity, required for Qwen3.5's contrib ops; or (b) llama-cpp-2 with GGUF | (a) KV loop + sampling; (b) none | (b) recommended for speed (Metal) | ≤0.6B–1B q4 only |
| speech-recognition (Whisper, Moonshine) | ort, same exports (Moonshine is ONNX-only); whisper-rs optional | log-mel + decoder loop + timestamps | whisper-rs Metal/CoreML for larger models | tiny/base fine on CPU |
| text-to-image (Janus-Pro-1B) | ort + hand port of transformers.js `generate_images` (CFG, 576 tokens) + image_decode; no alternative keeps the same model | full loop | "GPU required" stays: CPU q4 will be slow; WebGPU EP is experimental | treat as unsupported |
| stem-split (htdemucs) | ort, same pinned files | STFT/iSTFT/overlap-add from the JS worker | CPU (CoreML optional) | offline, slow |
| audio-to-midi (basic-pitch nmp.onnx) | ort or rten | note post-processing | trivial | trivial; real-time feasible |

What is genuinely impossible natively:
- Nothing is impossible natively. What can't be had cheaply:
  1. **GPU speed for q4 transformers on Mac via CoreML.** It is undocumented and likely falls back to CPU. The only GPU paths are the experimental ORT WebGPU EP, or a different engine (llama.cpp Metal, candle Metal, mistral.rs Metal) with different weights.
  2. **Bit-exact parity.** Native and WASM kernels differ, which the measured-tolerance policy already accepts.
  3. **Janus text-to-image or 1B+ LLMs interactively on a Pi** (compute and RAM).
  4. **A pure-Rust (no C++) build covering every node.** Qwen3.5's `LinearAttention` / `CausalConvWithState` and Janus's ops are not in rten, tract or candle. Coverage of the remaining models is plausible but unverified.

### Gaps
- No per-model op-coverage run on tract or rten, and no CoreML partition report per model (`ProfileComputePlan` would give it).
- No native timings for any LATCH model on M1 or Pi 5. These need a spike: ort + depth-anything-v2-small + yolov10s + whisper-base.en + nmp.onnx, run CPU vs CoreML on M1 and CPU on a Pi 5.
