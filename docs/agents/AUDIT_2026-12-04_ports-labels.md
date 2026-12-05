# Ports and labels audit (2026-12-04)

The maintainer asked for a check that node inputs and outputs are right ("remember the whole image
data thing") and that labels share one style. Run on `release-1.12.0` against all 398 definitions.

## How

- Every definition was dumped from the registry (`allNodes`) inside vitest.
- Image ports were listed by id and label, and each converter call was traced back to the port it
  reads: `convertToImageData`, `imageForInference`, `coerceInputToTexture`, `resolveEffectSource`
  and `convertToThreeTexture`.
- Each executor's `inputs.get` / `controls.get` / `outputs.set` ids were compared with its
  definition.
- A probe ran every node that needs no device, camera, network or model. Each ran with defaults,
  then with a sample value per input type, and every output value was compared with its declared
  type.

## Findings

1. **Image ports: fine now.** Every input that reaches an image converter is typed `texture`.
   That was the 1.11.0 bug class: Caption, Classify, Detect and VLA were typed `data`.
   - The converters accept everything the texture outputs emit: THREE.Texture backed by a canvas,
     an image, a video, or a render target.
   - Video-backed textures are drawn directly in `renderToCanvas`, since they sample black through
     the shader renderer.
   - Snapshot, Webcam Snapshot and Texture to Data output `ImageData` on `data` ports, which is
     right: only code nodes take it.
2. **Boolean outputs send 0/1.** 29 nodes (And, Or, Not, Compare, Equals, In Range, Is Empty,
   Changed, Latch, Timer.running, string and array tests, …) declare `boolean` and emit numbers.
   - Boolean inputs are fine: the engine's `coerceToPortType` turns 0/1 into false/true, and
     number inputs take them as is.
   - Text and `any` inputs see `1`/`0`, not `true`/`false`: Monitor, Template, Text Overlay,
     Function.
   - **Not changed.** Emitting real booleans changes what saved flows display and what code nodes
     receive. It's the maintainer's call.
3. **Labels:** 802 multi-word labels were Title Case and 188 sentence case. 10 used "colour",
   4 used "0-1", and there was one each of `level1`–`level4` (bellows delay param names),
   `Motors[]`, `Emissive Int.` and `0-1 X`.
   - All were fixed in 0b461177. Bellows params with no label now get one from their name.
   - `tests/unit/registry/labelStyle.test.ts` keeps the style.
   - Port ids sharing a label across nodes were checked too. The differences are deliberate
     (Trigger → Generate/Send/Capture).
4. **Dead reads**, harmless:
   - `audio-input` reads an `enabled` control it doesn't have (always on).
   - `transform-2d` reads `pivotX`/`pivotY` it doesn't have (pivot fixed at the centre).
   - `edge` and `mesh-warp` read values that only exist when set from code or saved state.

   Units (`(s)`, `(Hz)`, `(px)`, `(°)`, `(ms)`) and node names were already consistent.
