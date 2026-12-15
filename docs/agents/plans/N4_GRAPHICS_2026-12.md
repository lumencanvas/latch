# N4 Graphics, first part: the effect pass (design, 2026-12-13)

The part of N4 (`RUST_REWORK_PLAN_2026-12.md` §3.4, §5) that doesn't wait on decision 3
(whether three.c is a dependency): textures as values, the shader pass on `wgpu` with `naga`,
and the nodes that only render a full-screen shader. Written before building, as the BLE and
CONDUYT designs were.

## 1. What there is (read 2026-12-13)

- **30 nodes go through one function**, `runImageFx` (`registry/visual/shared.ts`):
  - 25 `image-fx-*` effects;
  - four generators (`gradient-texture`, `noise-texture`, `shape-texture`, `test-pattern`);
  - `edge-blend` (projection).

  Each is a `ShaderPreset` (`services/visual/ShaderPresets.ts`): one fragment shader, optional
  earlier passes with a scale, and uniforms that become controls and number ports.
- **`runImageFx`, in order:**
  1. It resolves `source`, which may be a texture, a canvas, a video (drawn to a canvas first,
     because video textures sample black), or a raw `WebGLTexture`.
  2. Errors:
     - With no source it answers `texture: null`.
     - A source of another kind gives `_error: 'Unsupported source. Connect a texture or video
       feed.'`.
     - A failed compile gives `_error` with the message, prefixed `Pass n: ` for a multipass
       preset.
  3. It works out the size: the source's, or for a generator its Width × Height controls
     (`|| undefined`), with each pass at `max(1, round(size × scale))`.
  4. It calls `renderer.setTime(ctx.totalTime)`.
  5. Uniform values (`fxUniformValues`): the wired input `??` the control `??` the default,
     coerced per type:
     - `float` is `Number(x) || 0`;
     - `int` is `Math.round(Number(x)) || 0`;
     - `select` is the option's index;
     - `bool` is truthiness;
     - `vec3` is a colour parse;
     - `vec2`/`vec4` are arrays;
     - `color[]` is the flattened list plus `_count`.
  6. Each stage is compiled once and cached under its render key: the node id for the last
     stage, `${id}_p${i}` for earlier passes.
  7. Each stage renders with `iChannel0` set to the previous stage's output (the source, for
     the first) and `iChannel1` set to the source.
- **The renderer (`ThreeShaderRenderer`), what a port has to match:**
  - **Compile:**
    - Presets compile in Shadertoy mode: the prefix declares `iTime`, `iResolution`, `iMouse`,
      `iFrame` and `iChannel0..3`, then the preset's uniform declarations, then the source,
      then a `main()` that calls `mainImage(fragColor, vUv * iResolution)`.
    - It is GLSL ES 1.0.
  - **Render:**
    - **Output size:** the size given, else `u_texture`'s image size, else the default 512².
    - **Render targets:** one per key and size; resizing frees the old one.
    - **Built-in uniforms:**
      - `iTime` is the last `setTime`;
      - `iResolution` is the output size;
      - `iMouse` is the output surface's pointer in this render's pixels;
      - **`iFrame` counts every `render` call in the process, every node and pass, not engine
        frames.**
    - **Samplers:** each channel is reset to a blank texture first, so an unbound sampler
      reads the blank.
    - **Errors:** a lost context renders nothing (`null`).
- **Tests and recordings today:**
  - The node tests check definitions only (`tests/helpers/fxNodeTest.ts`).
  - The executor tests mock the renderer.
  - The recorder writes a texture as `{"$opaque":"Texture"}`.
  - No image-fx node is in `native/ported.json`.

## 2. The split: logic replayed exactly, pixels diffed

A node's behaviour here is two things, checked two ways.

1. **Its logic.** Which stages it compiles, which uniforms it sets to which values, at which
   sizes, which texture goes into which channel, and what it outputs and when it errors.
   - This is replayed **exactly, in CI, with no GPU**. It is the same mechanism as the network
     stories.
   - **Recording side:** a fake renderer in vitest (`tests/helpers/fakeGfx.ts`, standing in for
     `getThreeShaderRenderer`) logs each call: `['gfxCompile', key, stageIndex]` and
     `['gfxRender', key, uniforms, w, h]`. Uniforms are by name, a texture as its handle, and
     `iTime`/`iFrame`/`iMouse` as the renderer would set them.
     - It answers like the real renderer: a texture per render key and size, with the size on
       its `image`.
     - Stories can script failures: a compile error with a message, a lost context.
   - **Replay side:** `RecordedNet` checks the native node's calls against the log, as it checks
     network calls, and answers what was recorded.
2. **The renderer's pixels.** Given a stage, its uniforms and its input pixels, what comes
   out. This is diffed **per stage against Chrome**, locally: it needs a GPU and Chrome.
   - This is the spike's harness (`spikes/rust-2026-12-09/parity/`, 46 of 48 stages exact or
     within 1/255), turned into a repeatable check:
     - the app's own renderer in Chrome writes `native/pixels/` (`tests/pixels/chrome.ts`, through
       `tests/pixels/receiver.mjs`; gitignored, and kept apart from `native/vectors/`, which a
       recording replaces wholesale);
     - `LATCH_PIXELS=$PWD/pixels cargo test -p latch-gfx --features gpu --test pixels` renders the
       same stages natively and diffs them.
   - **Result (2026-12-12, Metal vs Chrome on the same Mac, 250×140):** 46 of 48 stages exact or
     within 1/255; Film Grain max 30 / mean 0.11, Watercolor max 121 / mean 0.09 (held to a mean
     under 0.5). Sabotaged: no y flip, nearest sampling and ints packed as floats are each caught.
   - **Thresholds:** exact or ≤1/255 per channel. Film Grain and Watercolor are listed
     exceptions, because their `fract(sin(x) * 43758.5)` hash differs between ANGLE and Metal.
     Replacing that hash with a sin-free one is a change to `main` for him to take or leave.

## 3. Textures as values

- A texture is a **handle**, like a CONDUYT board:
  - it is recorded as `{"$handle":"texture"}`;
  - natively it is `Value::Opaque("handle:texture#<id>")`, with the id issued by the host.
- The host's table maps the id to the GPU texture and its size. Downstream nodes that need the
  size (`coerceInputToTexture` reads `image.width`) ask the host.
- Identity follows the browser:
  - one render key at one size gives the same texture every frame (three reuses the render
    target);
  - a new size gives a new one.
- No new `Value` variant. The board set the precedent, and `latch-value` stays free of GPU types.

## 4. The host's graphics surface

- `Net` is already the host's whole outside world: connections, devices, gamepads.
- Graphics gets its own trait, `latch_core::gfx::Gfx`, reached through
  `Net::gfx(&mut self) -> Option<&mut dyn Gfx>` (None: no GPU, so a node outputs what the
  browser does with a lost context).
  - That keeps one call log, in order, for a frame that both publishes and renders.
  - It needs no second `&mut` threaded through the engine.
- **The surface the effect pass needs** (three.c's scene calls come later, on the same trait). As
  built (`latch-core/src/gfx.rs`):
  - `set_time(t)`;
  - `compile(code, defs) -> Result<Shader, String>`;
  - `render(shader, uniforms, id, w, h) -> Option<texture>`;
  - `texture_size(&texture)`;
  - `gc_render_targets(owned)`, called by the visual GC (`gcVisualState`'s prefix rule);
  - `pixels(&texture)`, for the host only (`--png`, later a window).
  - `Targets` holds the bookkeeping every host shares: targets per (id, w, h), names, `iFrame`.
  - **Gap:** compiled shaders are never freed natively. A `latch run` starts once, so nothing
    piles up, but an editor host with Stop and Play needs a `free` (the browser's `disposeAll`).
- **Hosts:**
  - **`RecordedNet`** replays the calls.
  - **`latch-gfx`** (new crate, feature `gpu`, off by default) is the real renderer:
    - `wgpu` on Metal, Vulkan or GL;
    - the GLSL ES 1.0 → Vulkan GLSL 450 rewrite from the spike, ported to Rust and passed to
      wgpu's GLSL front end (naga);
    - one device per process;
    - render targets by key and size;
    - a blank texture;
    - `iFrame` counted per render.
  - `latch-cli --features gpu` builds it and hands it to `LiveNet::with_gfx` (wall clock) or
    `net::Offline` (frame by frame); `latch-net` doesn't depend on wgpu.
- **Shader sources:** the presets' GLSL and uniform lists come over the way the node definitions
  do, generated to `native/` (`latch-defs`, `presets.json`), with a drift test.

**Risk, recorded:**
- If three.c becomes a dependency (decision 3), it and this pass must share a device. The spike
  found that means driving wgpu-native's C API rather than the `wgpu` crate.
- The `Gfx` trait keeps that a change inside `latch-gfx`.

## 5. Order

Steps 1–4 are built (2026-12-12, commits 648225e6 → ccf0e109); step 5 is next.

1. **TypeScript:**
   - the fake renderer and the texture handle in recordings;
   - stories for `runImageFx`'s paths: no source, a wrong source, generator sizes, pass scales,
     uniform coercion per type, a compile failure, a lost context, resizes, iFrame across two
     nodes.
2. **Native logic:**
   - the `Gfx` trait and its replay;
   - `presets.json` and its drift test;
   - `runImageFx` and the 30 nodes;
   - everything replayed exactly, then sabotaged.
3. **`latch-gfx`:**
   - the rewrite and the wgpu renderer;
   - the pixel check against Chrome for every preset stage;
   - `latch run --features gpu`.
4. **Output:** `latch run --png <dir>` writes every texture output of the last frame as
   `<node>.<port>.png`. A sequence (every frame) and Main Output come with the output surface.
5. **Then the rest of `visual`:**
   - **Effect materials (built 2026-12-12):** `blur`, `blend`, `color-correction`, `displacement`
     and `transform-2d` draw with `compileEffectShader` materials, shared by every node under a
     key (`_blur`…) and kept for the session; nodes write uniforms onto them raw.
     - The fake logs `gfxEffect` once per key and, at each render, the material's uniforms as
       WebGL takes them by declared type (float `Number(v)`, int `Number(v) | 0`, vector
       components, sampler texture or `null`). That is all the pixels depend on, and a function
       value (`modeMap['toString']`) can't break the recording.
     - The fake and both native hosts take the browser's size fallback: no size given means
       `u_texture`'s (the material's, before the render's own uniforms; the blank texture is 1×1,
       a `null` none).
     - Native: `Gfx::effect`/`set_uniform`, state in `latch_core::gfx::Effects` (shared by the
       replay and wgpu), sources in `native/defs/effects.json` with a drift test.
     - Gap: for compiled (`compileShader`) materials the fallback still reads nothing, since no
       preset declares `u_texture`. The `shader` node's materials will need their state tracked
       the same way;
   - the rest, in the order `RUST_REMAINING_2026-12-15.md` §3 sets (measured by how many
     shipped flows each completes): `main-output` with `shader` (user GLSL, which needs a corpus
     to see what the rewrite misses), then `feedback` and `frame-delay` (targets kept across
     frames), the CPU pixel reads, the projection nodes, and the canvas nodes on tiny-skia.

## 6. His calls

- Whether CI gets a software GPU (Mesa lavapipe) to run the pixel check, or it stays local like
  the hardware checks.
- The sin-free hash for Film Grain and Watercolor (a change on `main` that alters their look
  slightly).
- Decision 3 (three.c), for the 3D half of N4.
