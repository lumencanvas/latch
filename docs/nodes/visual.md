# Visual Category

> Image/texture processing and shader effects using WebGL/Three.js in LATCH.

**Category Color:** Pink (`#EC4899`)
**Icon:** `image`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Analyze Image

Measures an image: its average colour, brightness and brightest point.

### Info

Shrinks its source to a 64 × 64 summary on the GPU and reads it back without holding up the frame, giving the average colour, average brightness and where the brightest spot is. Values lag the image by a frame or two.

**Tips:**
- Wire Brightness into an audio gain or a light, so the room reacts to the picture.
- Brightest X/Y follow a torch or phone light in a webcam: feed them to Shape Texture position.

**Works well with:** [Webcam](./inputs.md#webcam), [Shape Texture](#shape-texture), [Map Range](./math.md#map-range), [Smooth](./math.md#smooth)

| Property | Value |
|----------|-------|
| **ID** | `analyze-image` |
| **Icon** | `scan-search` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | analyze, average color, brightness, luminance, brightest point, analyze top, jit.3m, measure, tracking |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `color` | `array` | Average colour: [r, g, b], each 0–1 |
| `brightness` | `number` | Brightness: Average brightness, 0–1 |
| `brightestX` | `number` | Brightest X: 0–1 from the left |
| `brightestY` | `number` | Brightest Y: 0–1 from the bottom, like shader positions |

### Controls

None.

---

## Blend

Blend two textures together

### Info

Combines two texture inputs into a single output using a selectable blend mode and a mix slider: normal (a crossfade), add, multiply, screen, overlay, difference, subtract, lighten, darken, soft and hard light, colour dodge and burn. This is the standard way to layer visuals together; to switch between sources instead, use Select.

**Tips:**
- Animate the mix value with an LFO to crossfade between two sources rhythmically.
- Add mode is useful for combining bright elements on dark backgrounds without washing out the image.
- Difference of a live feed and a Frame Delay of it lights up only what moved.

**Works well with:** [Shader](#shader), [Webcam](./inputs.md#webcam), [Color Correction](#color-correction), [LFO](./timing.md#lfo), [Image Loader](#image-loader)

| Property | Value |
|----------|-------|
| **ID** | `blend` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | blend, mix, composite, layer, crossfade, merge, add, multiply, screen, overlay, difference, subtract, lighten, darken, soft light, hard light, dodge, burn, composite top, jit.op |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `a` | `texture` | A |
| `b` | `texture` | B |
| `mix` | `number` | Mix |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mix` | `slider` | `0.5` | 0 – 1, step 0.01 | Mix |
| `mode` | `select` | `normal` | `normal`, `add`, `multiply`, `screen`, `overlay`, `difference`, `subtract`, `lighten`, … (13) | Mode |

<!-- notes: blend -->
### Implementation
Uses a shader that implements blend modes:
- **normal**: Linear interpolation
- **add**: `a + b`
- **multiply**: `a * b`
- **screen**: `1 - (1-a) * (1-b)`
- **overlay**: Conditional multiply/screen
<!-- /notes -->

---

## Blob Tracker

Boxes, labels and connecting lines on everything that moves (the blob-tracking look)

### Info

The blob-tracking look from TouchDesigner and glitch-art edits: small boxes snap onto whatever moves, each tagged with an id and its coordinates, joined by thin lines like a network graph. Motion mode compares each frame with the last; Bright and Dark track light or shadow instead. The blobs also come out as data (count, activity, the biggest blob's position and a trigger on each new blob), so movement can drive sound.

**Tips:**
- Wire a Webcam texture into Source and Texture into a Main Output for the classic look.
- Invert inside and Everything to everything give the busiest, most glitchy result.
- Activity (0–1) is how much of the frame is moving: map it to a filter, a volume or a shader.
- New Blob fires when something starts moving: wire it to an instrument trigger to play the room.

**Works well with:** [Webcam](./inputs.md#webcam), [Video Player](#video-player), [Main Output](./outputs.md#main-output), [RGB Shift FX](#rgb-shift-fx), [Bellows Instrument](./audio.md#bellows-instrument)

| Property | Value |
|----------|-------|
| **ID** | `blob-track` |
| **Icon** | `scan` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | blob, tracking, motion, glitch, boxes, network, graph, touchdesigner, detection, aesthetic |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `sensitivity` | `number` | Sensitivity |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `blobs` | `data` | Blobs |
| `count` | `number` | Count |
| `activity` | `number` | Activity (0–1) |
| `x` | `number` | Biggest X (0–1) |
| `y` | `number` | Biggest Y (0–1) |
| `onset` | `trigger` | New Blob |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `motion` | `motion`, `bright`, `dark` | Track |
| `sensitivity` | `slider` | `0.6` | 0 – 1, step 0.01 | Sensitivity |
| `maxBlobs` | `number` | `24` | 1 – 64, step 1 | Max Blobs |
| `minSize` | `number` | `2` | 1 – 40, step 1 | Min Blob Size (cells) |
| `style` | `select` | `outline` | `outline`, `corners`, `invert`, `fill` | Box Style |
| `links` | `select` | `nearest` | `nearest`, `chain`, `all`, `none` | Lines |
| `labels` | `select` | `coords` | `coords`, `id`, `none` | Labels |
| `color` | `color` | `#ffffff` |  | Color |
| `lineWidth` | `slider` | `1` | 0.5 – 4, step 0.5 | Line Width |
| `showSource` | `toggle` | `true` |  | Show Video |

---

## Blur

Apply Gaussian blur to texture

### Info

Applies a Gaussian blur to the input texture. The radius controls how far the blur spreads, and the passes control determines quality. More passes produce a smoother result at the cost of performance.

**Tips:**
- Keep passes at 2 or 3 for a good balance between quality and speed; going above 5 rarely looks different.
- Animate the radius with an LFO for a pulsing depth-of-field effect.
- Use a small blur radius as a noise reduction step before feeding into edge detection or color correction.

**Works well with:** [Shader](#shader), [Blend](#blend), [Color Correction](#color-correction), [LFO](./timing.md#lfo), [Displacement](#displacement)

| Property | Value |
|----------|-------|
| **ID** | `blur` |
| **Icon** | `droplet` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | blur, gaussian, bloom, glow, soften, defocus, depth of field, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `radius` | `number` | Radius |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `radius` | `slider` | `5` | 0 – 50, step 0.5 | Radius |
| `passes` | `number` | `2` | 1 – 10 | Passes |

<!-- notes: blur -->
### Implementation
Uses separable Gaussian blur (horizontal then vertical passes) for efficiency. Multiple passes increase blur quality.
<!-- /notes -->

---

## Chroma Key FX

Green-screen keying — makes a key color transparent for compositing.

### Info

Removes a key color (green by default) by making matching pixels transparent, so the source can be composited over another layer with a Blend node. Similarity widens the keyed range, Smoothness softens the matte edge, and Spill Removal kills colored fringing.

**Tips:**
- Set Key Color by sampling your actual backdrop, then raise Similarity until it clears.
- Feed the keyed output and a background into a Blend node to composite.

**Works well with:** [Webcam](./inputs.md#webcam), [Blend](#blend), [Video Player](#video-player), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-chroma-key` |
| **Icon** | `eraser` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, chroma key, green screen, keying, matte, composite, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_similarity` | `number` | Similarity |
| `u_smoothness` | `number` | Smoothness |
| `u_spill` | `number` | Spill Removal |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_key_color` | `color` | `#00ff00` |  | Key Color |
| `u_similarity` | `slider` | `0.4` | 0 – 1, step 0.01 | Similarity |
| `u_smoothness` | `slider` | `0.1` | 0 – 0.5, step 0.01 | Smoothness |
| `u_spill` | `slider` | `0.1` | 0 – 1, step 0.01 | Spill Removal |

---

## Color

Create RGBA color value

### Info

Creates an RGBA color value from individual channel sliders or numeric inputs. Outputs both the combined color object and separate R, G, B, A channel values. Useful as a color source for shaders and visual effects.

**Tips:**
- Connect LFO nodes to individual channels to create animated color cycling without writing shader code.
- Use the separate channel outputs to feed different parts of a flow with the same base color values.
- Set alpha below 1.0 when using this as a tint layer through a blend node in normal mode.

**Works well with:** [Shader](#shader), [Blend](#blend), [LFO](./timing.md#lfo), [Color Correction](#color-correction), [Map Range](./math.md#map-range)

| Property | Value |
|----------|-------|
| **ID** | `color` |
| **Icon** | `palette` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | color, colour, rgb, rgba, swatch, picker, fill, solid, tint |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `r` | `number` | R |
| `g` | `number` | G |
| `b` | `number` | B |
| `a` | `number` | A |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `color` | `data` | Color |
| `r` | `number` | R |
| `g` | `number` | G |
| `b` | `number` | B |
| `a` | `number` | A |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `r` | `slider` | `1` | 0 – 1, step 0.01 | R |
| `g` | `slider` | `1` | 0 – 1, step 0.01 | G |
| `b` | `slider` | `1` | 0 – 1, step 0.01 | B |
| `a` | `slider` | `1` | 0 – 1, step 0.01 | A |

---

## Color Correction

Adjust brightness, contrast, saturation, hue, and gamma

### Info

Adjusts brightness, contrast, saturation, hue, and gamma of an input texture. All parameters can be driven by external inputs, making it easy to animate color grading in real time.

**Tips:**
- Drive the hue input with an LFO for a continuously shifting palette. The wired input is in turns (1 = a full trip around the color wheel), so an LFO swinging ±1 sweeps every hue; the slider is in degrees.
- Set saturation to 0 to convert any texture to grayscale before further processing.
- Small gamma adjustments (0.8 to 1.2) can significantly improve perceived contrast without clipping highlights.

**Works well with:** [Webcam](./inputs.md#webcam), [Blend](#blend), [Shader](#shader), [LFO](./timing.md#lfo), [Image Loader](#image-loader)

| Property | Value |
|----------|-------|
| **ID** | `color-correction` |
| **Icon** | `palette` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | color correction, grade, grading, levels, lut, brightness, contrast, saturation, hue, gamma, adjust |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `brightness` | `number` | Brightness |
| `contrast` | `number` | Contrast |
| `saturation` | `number` | Saturation |
| `hue` | `number` | Hue (turns) |
| `gamma` | `number` | Gamma |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `brightness` | `slider` | `0` | -1 – 1, step 0.01 | Brightness |
| `contrast` | `slider` | `1` | 0 – 3, step 0.01 | Contrast |
| `saturation` | `slider` | `1` | 0 – 3, step 0.01 | Saturation |
| `hue` | `slider` | `0` | -180 – 180, step 1 | Hue (°) |
| `gamma` | `slider` | `1` | 0.1 – 3, step 0.01 | Gamma |

---

## Color Map FX

Recolours by brightness through a palette or gradient: heat maps, false colour, duotones.

### Info

Looks up each pixel's brightness in a list of colours: dark pixels take the first colour, bright ones the last. Pick one of Color Ramp's palettes or Custom to edit your own gradient. Repeat and Offset cycle through the colours for psychedelic banding.

**Tips:**
- Fire or Heat on a webcam gives a thermal-camera look; two colours make a duotone.
- Animate Offset with a Time node to make the colours flow through the image.
- Mix below 1 tints the original instead of replacing it.

**Works well with:** [Color Ramp](#color-ramp), [Webcam](./inputs.md#webcam), [Levels FX](#levels-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-color-map` |
| **Icon** | `palette` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, color map, lookup top, false color, heat map, gradient map, duotone, palette, jit.charmap, lut |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_offset` | `number` | Offset |
| `u_repeat` | `number` | Repeat (×) |
| `u_mix` | `number` | Mix |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `palette` | `select` | `viridis` | `viridis`, `rainbow`, `heat`, `fire`, `ice`, `cool`, `grayscale`, `custom` | Palette: A Color Ramp palette, or Custom to edit the colours |
| `u_colors` | `gradient` | *(5 items)* |  | Colours Shown when `palette` is `custom`. |
| `u_offset` | `slider` | `0` | 0 – 1, step 0.005 | Offset |
| `u_repeat` | `slider` | `1` | 1 – 8, step 1 | Repeat (×) |
| `u_mix` | `slider` | `1` | 0 – 1, step 0.01 | Mix |

---

## Color Ramp

Map a 0–1 value to a colour via a gradient palette (colormap)

### Info

Maps a 0–1 input to a colour by sampling a gradient palette — the colour equivalent of Map Range. Pick a built-in colormap (viridis, rainbow, heat, fire, ice, cool, grayscale), or choose "custom" to interpolate between the Color A and Color B inputs. Outputs an [r,g,b,a] colour plus separate channels.

**Tips:**
- Drive T with an LFO, Noise, or audio level to cycle colours in time with your flow.
- Feed the colour output straight into a Shader uniform or a Color Correction tint.
- Use "custom" with two Color nodes for a simple two-stop brand-colour gradient.
- Enable Reverse to flip the palette direction.

**Works well with:** [LFO](./timing.md#lfo), [Noise](./math.md#noise), [Audio Analyzer](./audio.md#audio-analyzer), [Shader](#shader), [Color](#color)

| Property | Value |
|----------|-------|
| **ID** | `color-ramp` |
| **Icon** | `palette` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | color ramp, gradient, palette, colormap, lut, lookup, heatmap, rainbow, viridis, color |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `t` | `number` | T |
| `colorA` | `data` | Color A |
| `colorB` | `data` | Color B |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `color` | `data` | Color |
| `r` | `number` | R |
| `g` | `number` | G |
| `b` | `number` | B |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `preset` | `select` | `viridis` | `viridis`, `rainbow`, `heat`, `fire`, `ice`, `cool`, `grayscale`, `custom` | Palette |
| `reverse` | `toggle` | `false` |  | Reverse |

---

## Crop FX

Keeps a rectangle of the image, cut in from each edge.

### Info

Cuts each edge in by a fraction of the frame. Fill stretches what is left to the full frame; In place keeps it where it was and clears the rest, ready to layer with Blend.

**Tips:**
- Animate Left and Right together with an LFO for a letterbox that breathes.
- Use In place with Blend to cut a window in one image over another.

**Works well with:** [Transform 2D](#transform-2d), [Blend](#blend), [Tile FX](#tile-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-crop` |
| **Icon** | `crop` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, crop, crop top, cut, frame, trim, jit.matrix srcdim, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_left` | `number` | Left |
| `u_right` | `number` | Right |
| `u_top` | `number` | Top |
| `u_bottom` | `number` | Bottom |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_left` | `slider` | `0.1` | 0 – 0.49, step 0.005 | Left |
| `u_right` | `slider` | `0.1` | 0 – 0.49, step 0.005 | Right |
| `u_top` | `slider` | `0.1` | 0 – 0.49, step 0.005 | Top |
| `u_bottom` | `slider` | `0.1` | 0 – 0.49, step 0.005 | Bottom |
| `u_mode` | `select` | `fill` | `fill`, `inplace` | Mode |

---

## CRT FX

Makes the image look like an old tube TV: curved glass, scanlines, an RGB mask.

### Info

Bends the image as if on curved glass, darkens alternate lines, adds the red-green-blue stripes of a tube's aperture mask and darkens the corners. Each part has its own amount.

**Tips:**
- Pair with Glow FX for the bloom of a real tube.
- For scanlines alone, Scanlines FX is lighter.

**Works well with:** [Glow FX](#glow-fx), [Scanlines FX](#scanlines-fx), [Film Grain FX](#film-grain-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-crt` |
| **Icon** | `tv` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, crt, retro, tv, scanlines, vhs, arcade, jit.fx, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_curvature` | `number` | Curvature |
| `u_scanlines` | `number` | Scanlines |
| `u_mask` | `number` | RGB mask |
| `u_vignette` | `number` | Vignette |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_curvature` | `slider` | `0.15` | 0 – 0.5, step 0.005 | Curvature |
| `u_scanlines` | `slider` | `0.4` | 0 – 1, step 0.01 | Scanlines |
| `u_mask` | `slider` | `0.3` | 0 – 1, step 0.01 | RGB mask |
| `u_vignette` | `slider` | `0.4` | 0 – 1, step 0.01 | Vignette |

---

## CV Background Subtraction

Isolate moving foreground from a static background (OpenCV.js MOG2)

### Info

Learns the static background of a feed over time (OpenCV.js MOG2, CPU) and outputs a white-on-black mask of the moving foreground, plus the foreground pixel ratio for reacting to overall motion. Keep the camera still so only moving subjects light up. The subtractor adapts continuously — History sets how fast it forgets.

**Tips:**
- Hold the source steady; the model needs a few seconds to learn the background.
- Lower Sensitivity (varThreshold) to catch subtler motion at the cost of more noise.
- Drive a gate/envelope from the Foreground output to trigger on movement; pair with CV Morphology to clean the mask.

**Works well with:** [Webcam](./inputs.md#webcam), [CV Morphology](./opencv.md#cv-morphology), [CV Contours](./opencv.md#cv-contours), [Main Output](./outputs.md#main-output), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `cv-background-subtraction` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, background subtraction, mog2, motion, foreground, mask, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Mask |
| `foreground` | `number` | Foreground |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `history` | `number` | `500` | 1 – 5000 | History |
| `varThreshold` | `slider` | `16` | 1 – 100, step 1 | Sensitivity |
| `detectShadows` | `toggle` | `true` |  | Detect Shadows |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## CV Blur

Gaussian or median blur with OpenCV.js

### Info

Blurs the source frame (OpenCV.js, CPU). Gaussian is a smooth low-pass blur; Median removes salt-and-pepper noise while preserving edges. Kernel size is forced to an odd value.

**Tips:**
- Use Median to clean speckle noise before edge detection.
- Larger kernels blur more but cost more CPU — raise Frame Interval if needed.

**Works well with:** [CV Canny Edges](./opencv.md#cv-canny-edges), [CV Threshold](./opencv.md#cv-threshold), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-blur` |
| **Icon** | `droplet` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, blur, gaussian, median, smooth, denoise, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `mode` | `select` | `gaussian` | `gaussian`, `median` | Mode |
| `kernel` | `slider` | `5` | 1 – 51, step 2 | Kernel Size |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## CV Optical Flow

Dense Farneback optical flow visualized as a motion field

### Info

Computes dense optical flow (OpenCV.js Farneback, CPU) between consecutive frames and renders it as the classic flow field: hue encodes motion direction and brightness encodes speed. Also outputs the mean motion magnitude as a number for triggering on movement.

**Tips:**
- Hold the camera still — only moving regions light up.
- Larger Window Size smooths the flow but costs more CPU; raise Frame Interval if it stutters.
- Drive a gate or envelope from the Motion output to react to movement in the scene.

**Works well with:** [Webcam](./inputs.md#webcam), [CV Blur](#cv-blur), [Main Output](./outputs.md#main-output), [Gate](./logic.md#gate)

| Property | Value |
|----------|-------|
| **ID** | `cv-optical-flow` |
| **Icon** | `wind` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, optical flow, farneback, motion, movement, flow, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Flow |
| `motion` | `number` | Motion |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `winSize` | `slider` | `15` | 3 – 51, step 2 | Window Size |
| `levels` | `number` | `3` | 1 – 6 | Pyramid Levels |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## Displacement

Displace texture using displacement map

### Info

Warps the input texture by using a second texture as a displacement map. The brightness values of the displacement map shift pixel positions in the source. Strength controls how far pixels are moved, and channel selects which map channels drive the displacement axes.

**Tips:**
- Feed a noise shader into the displacement map input for organic, fluid-like distortion.
- Animate the strength value with an LFO to pulse the distortion in and out.
- The rg channel mode gives independent horizontal and vertical displacement; use r for horizontal only. rgb works like rg but the blue channel scales the amount per pixel.

**Works well with:** [Shader](#shader), [Blur](#blur), [Webcam](./inputs.md#webcam), [LFO](./timing.md#lfo), [Blend](#blend)

| Property | Value |
|----------|-------|
| **ID** | `displacement` |
| **Icon** | `move` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | displacement, displace, warp, distortion, glitch, liquify, map, effect |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `displacement` | `texture` | Displacement Map |
| `strength` | `number` | Strength |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `strength` | `slider` | `0.1` | 0 – 1, step 0.01 | Strength |
| `channel` | `select` | `rg` | `r`, `rg`, `rgb` | Channel |

---

## Dither FX

Ordered (Bayer) dithering with color quantization.

### Info

Applies a 4×4 ordered (Bayer) dither pattern while quantizing colors, for a classic 1-bit / GameBoy / newsprint look. Levels sets the palette depth; Pixel Scale enlarges the dither cells.

**Tips:**
- Levels = 2 gives a stark 1-bit look; raise it for more tonal range.
- Increase Pixel Scale for a chunkier, more visible dither grid.

**Works well with:** [Webcam](./inputs.md#webcam), [Posterize FX](#posterize-fx), [CV Grayscale](./opencv.md#cv-grayscale), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-dither` |
| **Icon** | `grip` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, dither, bayer, retro, lo-fi, effect, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_levels` | `number` | Levels |
| `u_scale` | `number` | Pixel Scale |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_levels` | `slider` | `3` | 2 – 8, step 1 | Levels |
| `u_scale` | `slider` | `1` | 1 – 8, step 1 | Pixel Scale |

---

## Edges FX

Finds edges and draws them white on black (GPU Sobel).

### Info

Detects edges with a Sobel filter on the GPU and shows them as white lines on black. Threshold sets how strong an edge must be to show. It is the Edge Detection shader preset as a node; CV Canny gives thinner, cleaner lines through OpenCV.

**Tips:**
- Blend the edges over the original in Screen mode for a comic look.
- Lower Threshold for more detail, raise it to keep only bold outlines.

**Works well with:** [Webcam](./inputs.md#webcam), [Blend](#blend), [CV Canny Edges](./opencv.md#cv-canny-edges), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-edges` |
| **Icon** | `scan-line` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, edges, edge top, sobel, outline, line art, contour, jit.sobel, canny |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_threshold` | `number` | Threshold |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_threshold` | `slider` | `0.1` | 0 – 1, step 0.01 | Threshold |

---

## Emboss FX

Turns the image into a raised relief lit from one side.

### Info

Shades the image as if its brightness were height, lit from Light angle: edges facing the light brighten, those facing away darken, and flat areas turn mid grey. Colour blends the source colour back in.

**Tips:**
- Rotate the light with an LFO for a slowly turning relief.
- Raise Size for broad, soft relief; keep it at 1 for crisp engraved lines.

**Works well with:** [Edges FX](#edges-fx), [Normal Map FX](#normal-map-fx), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-emboss` |
| **Icon** | `mountain` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, emboss, emboss top, relief, bevel, stamp, 3d look, jit.fx, texture |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_strength` | `number` | Strength |
| `u_angle` | `number` | Light angle (°) |
| `u_size` | `number` | Size (px) |
| `u_color_mix` | `number` | Colour |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_strength` | `slider` | `2` | 0 – 10, step 0.1 | Strength |
| `u_angle` | `slider` | `135` | 0 – 360, step 1 | Light angle (°) |
| `u_size` | `slider` | `1` | 0.5 – 6, step 0.1 | Size (px) |
| `u_color_mix` | `slider` | `0` | 0 – 1, step 0.01 | Colour |

---

## Emulator

Run a retro game ROM with EmulatorJS — outputs video + audio and takes controller inlets

### Info

Runs a retro game ROM in the browser with EmulatorJS (libretro cores). Upload a ROM in the editor (stored in IndexedDB), pick a system (or auto-detect from the file), and Load. The emulator canvas is exposed as a Video texture and its sound as an Audio output, so you can route them through other nodes. It shows one controller inlet per player the core supports — feed them with the Gamepad node or a CLASP receive carrying a ControllerState. Resize the node to resize the emulator. Only one emulator can run at a time.

**Tips:**
- Upload a ROM via the ROM picker, then press Load.
- Wire a Gamepad → Player 1, and Video → Main Output, Audio → Audio Output.
- A CLASP receive whose value is a ControllerState can drive a remote player.
- Drag the bottom-right corner to resize the emulator.

**Works well with:** [Gamepad](./inputs.md#gamepad), [Visual Gamepad](./inputs.md#visual-gamepad), [Main Output](./outputs.md#main-output), [Audio Output](./audio.md#audio-output)

| Property | Value |
|----------|-------|
| **ID** | `emulator` |
| **Icon** | `gamepad-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | emulator, emulatorjs, retro, game, rom, libretro, video |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `start` | `trigger` | Start |
| `stop` | `trigger` | Stop |
| `reset` | `trigger` | Reset |
| `controller0` | `data` | Player 1 |
| `controller1` | `data` | Player 2 |
| `controller2` | `data` | Player 3 |
| `controller3` | `data` | Player 4 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Video |
| `audio` | `audio` | Audio |
| `running` | `boolean` | Running |
| `system` | `string` | System |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `rom` | `asset-picker` | — |  | ROM |
| `core` | `select` | `auto` | `auto`, `nes`, `snes`, `n64`, `gb`, `gbc`, `gba`, `genesis`, … (12) | System |
| `volume` | `number` | `0.5` | 0 – 1, step 0.05 | Volume |
| `pathToData` | `text` | `https://cdn.emulatorjs.org/stable/data/` |  | EmulatorJS data URL |

---

## Feedback FX

Trails and echoes: the last frame, zoomed, turned and faded, under the source.

### Info

Feeds the output back into itself: each frame, the last frame is zoomed, rotated, shifted, hue-shifted and faded by Amount, then mixed under the source. Moving sources leave trails; a little zoom makes tunnels.

**Tips:**
- Amount near 1 gives long trails; around 0.8 they fade fast. Above 1.0 zoom pulls the trail outward, below pulls it in.
- Small Rotate plus Zoom makes a spiral tunnel; Hue Shift cycles the colours as the trail ages.
- Wire an LFO or audio level into Zoom or Rotate, and a trigger into Reset to clear it on a beat.

**Works well with:** [Webcam](./inputs.md#webcam), [Shader](#shader), [Blur](#blur), [Kaleidoscope FX](#kaleidoscope-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `feedback` |
| **Icon** | `refresh-ccw-dot` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | feedback, trails, echo, video feedback, feedback top, cache, jit.fx, gemframebuffer, tunnel, vj, fx |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `reset` | `trigger` | Reset: Clear the trail |
| `u_amount` | `number` | Amount |
| `u_zoom` | `number` | Zoom (×) |
| `u_rotate` | `number` | Rotate (°) |
| `u_offset_x` | `number` | Offset X |
| `u_offset_y` | `number` | Offset Y |
| `u_hue` | `number` | Hue Shift (°) |
| `u_blur` | `number` | Blur (px) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_amount` | `slider` | `0.9` | 0 – 1, step 0.01 | Amount |
| `u_zoom` | `slider` | `1.01` | 0.8 – 1.2, step 0.001 | Zoom (×) |
| `u_rotate` | `slider` | `0` | -10 – 10, step 0.1 | Rotate (°) |
| `u_offset_x` | `slider` | `0` | -0.05 – 0.05, step 0.001 | Offset X |
| `u_offset_y` | `slider` | `0` | -0.05 – 0.05, step 0.001 | Offset Y |
| `u_hue` | `slider` | `0` | -30 – 30, step 0.5 | Hue Shift (°) |
| `u_blur` | `slider` | `0` | 0 – 4, step 0.1 | Blur (px) |
| `u_mode` | `select` | `lighten` | `lighten`, `add`, `over` | Mix |

---

## Film Grain FX

Adds moving film grain and a little flicker.

### Info

Adds fresh random grain 24 times a second, with an optional gentle brightness flicker. Grain size sets how coarse it is; Mono grain keeps it grey instead of coloured.

**Tips:**
- A small Amount (0.05–0.1) takes the clean digital edge off generated visuals.
- Coarse coloured grain with flicker reads as old VHS.

**Works well with:** [CRT FX](#crt-fx), [Levels FX](#levels-fx), [Video Player](#video-player), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-film-grain` |
| **Icon** | `film` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, film grain, noise, grain, film, analog, jit.noise, texture, retro |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_amount` | `number` | Amount |
| `u_size` | `number` | Grain size (px) |
| `u_flicker` | `number` | Flicker |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_amount` | `slider` | `0.12` | 0 – 0.6, step 0.005 | Amount |
| `u_size` | `slider` | `1.5` | 1 – 6, step 0.1 | Grain size (px) |
| `u_flicker` | `slider` | `0.03` | 0 – 0.3, step 0.005 | Flicker |
| `u_mono` | `toggle` | `true` |  | Mono grain |

---

## Frame Delay

Shows the source as it was a number of frames ago.

### Info

Keeps the last frames of its source and shows the one from the chosen number of frames ago. Mix it with the live source in Blend for echoes, or difference them to see motion.

**Tips:**
- Delay is capped by GPU memory (256 MB): the Delay output shows the delay actually used. Half or Quarter resolution holds four or sixteen times more frames.
- Blend the delayed and live feeds in Difference mode to light up only what moved.

**Works well with:** [Webcam](./inputs.md#webcam), [Blend](#blend), [Feedback FX](#feedback-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `frame-delay` |
| **Icon** | `history` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | delay, frame delay, time machine, cache, jit.fx.tp.delay, echo, video delay, buffer, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `frames` | `number` | Delay (frames) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `delay` | `number` | Delay: The delay actually used, in frames (capped by memory) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `frames` | `number` | `30` | 1 – 600, step 1 | Delay (frames): How far back to show; at 60 fps, 60 frames is one second |
| `resolution` | `select` | `half` | `full`, `half`, `quarter` | Resolution: Lower resolution holds more frames in the same memory |

---

## Glitch FX

Digital glitch / datamosh effect — block displacement and RGB tearing.

### Info

Applies a GPU glitch effect to the source texture: random block offsets, scanline jumps, and RGB split that re-roll over time. Runs every frame on the GPU.

**Tips:**
- Drive Intensity from an audio or LFO node for beat-reactive glitching.
- Keep Speed low for sparse, punctuated glitches; raise it for constant chaos.

**Works well with:** [Webcam](./inputs.md#webcam), [Shader](#shader), [Blend](#blend), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-glitch` |
| **Icon** | `zap` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, glitch, datamosh, effect, video, vj, distortion |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_intensity` | `number` | Intensity |
| `u_speed` | `number` | Speed |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_intensity` | `slider` | `0.5` | 0 – 1, step 0.01 | Intensity |
| `u_speed` | `slider` | `5` | 0 – 20, step 0.5 | Speed |

---

## Glow FX

Makes bright areas bloom with a soft halo.

### Info

Takes the parts brighter than Threshold, blurs them at half resolution, and adds them back on top, so highlights bloom. Radius sets the halo size and Intensity how strong it is.

**Tips:**
- Lower Threshold until only the lights you want are glowing, then raise Intensity.
- Wire an audio level into Intensity for a glow that pumps with the music.

**Works well with:** [Shader](#shader), [Feedback FX](#feedback-fx), [CRT FX](#crt-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-glow` |
| **Icon** | `sun` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, glow, bloom, bloom top, halo, light, jit.gl.slab, dreamy, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_threshold` | `number` | Threshold |
| `u_radius` | `number` | Radius (px) |
| `u_intensity` | `number` | Intensity |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_threshold` | `slider` | `0.6` | 0 – 1, step 0.01 | Threshold |
| `u_radius` | `slider` | `8` | 0 – 32, step 0.5 | Radius (px) |
| `u_intensity` | `slider` | `1.2` | 0 – 4, step 0.05 | Intensity |

---

## Gradient Texture

A smooth two-colour gradient at any angle.

### Info

Fills the frame with a linear gradient from Color 1 to Color 2, turned by Angle. A quick background, or a mask to fade between two images with Blend.

**Tips:**
- Wire a Time node through Wrap into Angle for a slowly turning gradient.
- Use it as the B input of Blend in Multiply mode to darken one side of an image.

**Works well with:** [Blend](#blend), [Color Map FX](#color-map-fx), [Shader](#shader), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `gradient-texture` |
| **Icon** | `blend` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | gradient, ramp, ramp top, linear gradient, background, fade, texture, generator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `u_angle` | `number` | Angle |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_color1` | `color` | `[1,0,0.5]` |  | Color 1 |
| `u_color2` | `color` | `[0,0.5,1]` |  | Color 2 |
| `u_angle` | `slider` | `0` | 0 – 6.28, step 0.01 | Angle |
| `width` | `number` | `1280` | 16 – 4096, step 1 | Width (px): Output width in pixels |
| `height` | `number` | `720` | 16 – 4096, step 1 | Height (px): Output height in pixels |

---

## Image Loader

Load images from URL, file, or asset library

### Info

Loads a still image from a URL, local file, or the built-in asset library and outputs it as a texture. Also provides the image dimensions and a loading state. Supports reload via trigger input.

**Tips:**
- Use the reload trigger input to swap images at runtime without rebuilding connections.
- Set cross-origin to none when loading local files to avoid unnecessary CORS restrictions.
- The loading output can gate downstream nodes so they only process after the image is ready.

**Works well with:** [Blend](#blend), [Shader](#shader), [Displacement](#displacement), [Color Correction](#color-correction), [Start](./timing.md#start)

| Property | Value |
|----------|-------|
| **ID** | `image-loader` |
| **Icon** | `image` |
| **Version** | 1.1.0 |
| **Platforms** | web, electron |
| **Tags** | image, picture, photo, load, file, texture, source, still |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL |
| `trigger` | `trigger` | Reload |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `assetId` | `asset-picker` | — |  | Asset |
| `url` | `text` | `""` |  | Or URL |
| `crossOrigin` | `select` | `anonymous` | `anonymous`, `use-credentials`, `none` | Cross Origin |

---

## Kaleidoscope FX

Mirror-segment kaleidoscope symmetry.

### Info

Reflects the source into radial mirror segments for a kaleidoscope effect. Segments sets how many mirror wedges; Rotation spins the pattern.

**Tips:**
- Connect a Time node to Rotation for a continuously turning kaleidoscope.
- Feed a moving source (webcam, shader) for the most striking results.

**Works well with:** [Webcam](./inputs.md#webcam), [Shader](#shader), [Blend](#blend), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-kaleidoscope` |
| **Icon** | `aperture` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, kaleidoscope, mirror, symmetry, effect, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_segments` | `number` | Segments |
| `u_rotation` | `number` | Rotation |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_segments` | `slider` | `6` | 2 – 16, step 1 | Segments |
| `u_rotation` | `slider` | `0` | 0 – 6.28, step 0.01 | Rotation |

---

## Lens FX

Bends the image like a lens: barrel (fisheye) or pincushion.

### Info

Distorts the image radially. A positive Amount bulges it like a fisheye (barrel); a negative one pinches it (pincushion). Zoom crops back in to hide the edges.

**Tips:**
- A small negative Amount undoes the barrel of a wide webcam lens.
- Wire an audio level into Amount for a bass-driven bulge.

**Works well with:** [Webcam](./inputs.md#webcam), [Crop FX](#crop-fx), [Shader](#shader), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-lens` |
| **Icon** | `aperture` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, lens, lens distort top, fisheye, barrel, pincushion, distortion, jit.gl.pix, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_amount` | `number` | Amount (barrel + / pinch −) |
| `u_zoom` | `number` | Zoom (×) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_amount` | `slider` | `0.4` | -1 – 1, step 0.01 | Amount (barrel + / pinch −) |
| `u_zoom` | `slider` | `1` | 0.5 – 2, step 0.01 | Zoom (×) |

---

## Levels FX

Sets black and white points and gamma, like Levels in a photo editor.

### Info

Remaps brightness: anything below In black becomes black, above In white becomes white, Gamma bends the middle, and Out black/white set the final range. Setting Out black above Out white inverts the image.

**Tips:**
- Pull In black up and In white down to add punch to a flat webcam.
- Out black 1, Out white 0 is an invert; set Gamma below 1 to lift the shadows.

**Works well with:** [Color Correction](#color-correction), [Threshold FX](#threshold-fx), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-levels` |
| **Icon** | `sliders-horizontal` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, levels, level top, contrast, gamma, black point, white point, invert, jit.brcosa, correction |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_in_black` | `number` | In black |
| `u_in_white` | `number` | In white |
| `u_gamma` | `number` | Gamma |
| `u_out_black` | `number` | Out black |
| `u_out_white` | `number` | Out white |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_in_black` | `slider` | `0` | 0 – 1, step 0.005 | In black |
| `u_in_white` | `slider` | `1` | 0 – 1, step 0.005 | In white |
| `u_gamma` | `slider` | `1` | 0.1 – 5, step 0.01 | Gamma |
| `u_out_black` | `slider` | `0` | 0 – 1, step 0.005 | Out black |
| `u_out_white` | `slider` | `1` | 0 – 1, step 0.005 | Out white |

---

## Luma Key FX

Makes dark (or bright) areas transparent so layers show through.

### Info

Keys out by brightness: pixels darker than Threshold become transparent (or brighter ones, with Key out bright). Softness feathers the edge. Layer the result over another image with Blend.

**Tips:**
- Key the black background off a shader so only its shapes sit over the webcam.
- For a green screen use Chroma Key FX instead.

**Works well with:** [Blend](#blend), [Chroma Key FX](#chroma-key-fx), [Shader](#shader), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-luma-key` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, luma key, lumakey top, key, matte, transparent, alpha, jit.lumakey, compositing |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_threshold` | `number` | Threshold |
| `u_softness` | `number` | Softness |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_threshold` | `slider` | `0.2` | 0 – 1, step 0.005 | Threshold |
| `u_softness` | `slider` | `0.1` | 0 – 0.5, step 0.005 | Softness |
| `u_invert` | `toggle` | `false` |  | Key out bright |

---

## Mirror FX

Reflects one half of the image onto the other half, or one quarter onto all four.

### Info

Keeps one half (left, right, top or bottom) and mirrors it onto the other, for instant symmetry; Top-left quarter mirrors one corner onto all four.

**Tips:**
- Mirror a webcam left half for a symmetric face.
- For more than four mirrors, use Kaleidoscope FX.

**Works well with:** [Webcam](./inputs.md#webcam), [Kaleidoscope FX](#kaleidoscope-fx), [Tile FX](#tile-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-mirror` |
| **Icon** | `flip-horizontal-2` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, mirror, mirror top, flip, symmetry, reflect, kaleidoscope, jit.dimmap, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_mode` | `select` | `left` | `left`, `right`, `top`, `bottom`, `quad` | Keep |

---

## Noise Texture

Animated smooth noise, for organic movement, masks and displacement.

### Info

Draws animated fractal noise: Scale sets the size of the blobs, Octaves adds finer detail, Speed sets how fast it drifts. Use it as a mask, a displacement map, or a living background.

**Tips:**
- Feed it into Displacement or Normal Map FX for organic surfaces.
- Color Map FX turns the grey noise into fire, ice or any palette.

**Works well with:** [Displacement](#displacement), [Color Map FX](#color-map-fx), [Normal Map FX](#normal-map-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `noise-texture` |
| **Icon** | `waves` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | noise, noise top, perlin, fbm, procedural, texture, clouds, jit.noise, generator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `u_scale` | `number` | Scale |
| `u_speed` | `number` | Speed |
| `u_octaves` | `number` | Octaves |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_scale` | `slider` | `5` | 0.1 – 20, step 0.1 | Scale |
| `u_speed` | `slider` | `1` | 0 – 5, step 0.1 | Speed |
| `u_octaves` | `slider` | `4` | 1 – 8, step 1 | Octaves |
| `width` | `number` | `1280` | 16 – 4096, step 1 | Width (px): Output width in pixels |
| `height` | `number` | `720` | 16 – 4096, step 1 | Height (px): Output height in pixels |

---

## Normal Map FX

Turns brightness into a normal map for lighting 3D materials.

### Info

Treats brightness as height and outputs the surface direction at each pixel as colour (a tangent-space normal map), the purple-blue image 3D materials use to fake bumps. Strength sets how steep the bumps are.

**Tips:**
- Feed a noise texture in and wire the output to a 3D material's normal map for a bumpy surface.
- Turn on Flip green if the bumps look inverted in an engine that uses the DirectX convention.

**Works well with:** [Material 3D](./3d.md#material-3d), [Shader](#shader), [Emboss FX](#emboss-fx), [Render 3D](./3d.md#render-3d)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-normal-map` |
| **Icon** | `layers-3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, normal map, normal map top, bump, height map, material, 3d, jit.normalize, texture |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_strength` | `number` | Strength |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_strength` | `slider` | `3` | 0 – 20, step 0.1 | Strength |
| `u_flip_y` | `toggle` | `false` |  | Flip green (DirectX) |

---

## Painterly FX

Turns the image into flat, brush-like patches while keeping edges sharp.

### Info

A Kuwahara filter: around each pixel it averages four small squares and keeps the flattest one, so smooth areas turn into flat patches while edges stay crisp, like oil paint. Brush size sets the patch size.

**Tips:**
- Brush size 2–3 keeps faces readable; 5 is very abstract (and the slowest).
- Follow it with Edges FX blended on top for an inked cartoon.

**Works well with:** [Webcam](./inputs.md#webcam), [Edges FX](#edges-fx), [Levels FX](#levels-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-painterly` |
| **Icon** | `brush` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, painterly, kuwahara, oil paint, watercolor, cartoon, stylize, jit.fx, artistic |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_radius` | `number` | Brush size |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_radius` | `slider` | `3` | 1 – 5, step 1 | Brush size |

---

## Pixel At

Reads the colour of one point of an image.

### Info

Samples one point of its source and outputs its colour and brightness, read back from the GPU without holding up the frame (a frame or two late). Move the point with the X and Y sliders or wire them.

**Tips:**
- Point it at a spot in a webcam image and wire Brightness to trigger something when a light turns on.
- Wire Pointer X/Y in to read whatever is under the mouse on the output.

**Works well with:** [Webcam](./inputs.md#webcam), [Analyze Image](#analyze-image), [Compare](./logic.md#compare), [Color Ramp](#color-ramp)

| Property | Value |
|----------|-------|
| **ID** | `pixel-at` |
| **Icon** | `pipette` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | pixel, color picker, eyedropper, sample, pick, pixel at, jit.spill, probe, read |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `x` | `number` | X |
| `y` | `number` | Y |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `color` | `array` | Colour: [r, g, b, a], each 0–1 |
| `r` | `number` | Red |
| `g` | `number` | Green |
| `b` | `number` | Blue |
| `brightness` | `number` | Brightness |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `x` | `slider` | `0.5` | 0 – 1, step 0.001 | X: 0–1 from the left |
| `y` | `slider` | `0.5` | 0 – 1, step 0.001 | Y: 0–1 from the bottom, like shader positions |

---

## Pixel Sort FX

Sorts runs of pixels by brightness into glitchy streaks.

### Info

Sorts pixels along rows (or columns) by brightness, but only those whose brightness is inside the Range, so mid-tones melt into streaks while shadows and highlights hold. Live re-sorts every frame for short streaks on video; Accumulate keeps sorting the same image, so streaks grow until you Reset.

**Tips:**
- Narrow the Range to sort only part of the image; widen it to melt everything.
- Accumulate on a still image or a paused video makes the classic long pixel-sort streaks.
- Each step is a full pass on the GPU: raise Steps for longer streaks, or lower Resolution to keep it fast.

**Works well with:** [Webcam](./inputs.md#webcam), [Glitch FX](#glitch-fx), [RGB Shift FX](#rgb-shift-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-pixel-sort` |
| **Icon** | `arrow-down-wide-narrow` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, pixel sort, pixelsort, glitch, sort, databending, streaks, jit.fx, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `reset` | `trigger` | Reset: Start sorting again from the source (Accumulate mode) |
| `u_low` | `number` | Range low |
| `u_high` | `number` | Range high |
| `steps` | `number` | Steps per frame |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_low` | `slider` | `0.25` | 0 – 1, step 0.01 | Range low |
| `u_high` | `slider` | `0.85` | 0 – 1, step 0.01 | Range high |
| `u_direction` | `select` | `horizontal` | `horizontal`, `vertical` | Direction |
| `u_reverse` | `toggle` | `false` |  | Reverse order |
| `steps` | `number` | `24` | 1 – 96, step 1 | Steps per frame: Sort steps each frame: longer streaks cost more |
| `mode` | `select` | `live` | `live`, `accumulate` | Mode: Live sorts each new frame; Accumulate keeps sorting the last result until Reset |
| `resolution` | `select` | `half` | `full`, `half`, `quarter` | Resolution: Lower resolution sorts longer streaks for the same cost |

---

## Pixelate FX

Mosaic / pixelation effect by quantizing UV coordinates.

### Info

Snaps the image to a coarse grid for a blocky, retro mosaic look. Pixels sets the grid resolution (lower = chunkier).

**Tips:**
- Automate Pixels from an audio envelope to "resolve" the image on a beat.
- Stack with Posterize for a true 8-bit aesthetic.

**Works well with:** [Webcam](./inputs.md#webcam), [Posterize FX](#posterize-fx), [Blend](#blend), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-pixelate` |
| **Icon** | `grid-3x3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, pixelate, mosaic, lo-fi, effect, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_pixels` | `number` | Pixels |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_pixels` | `slider` | `64` | 4 – 512, step 4 | Pixels |

---

## Posterize FX

Quantize colors into a small number of discrete bands.

### Info

Reduces each color channel to a small number of levels for a flat, screen-printed / poster look. Lower Levels = stronger banding.

**Tips:**
- Combine with Pixelate for a true lo-fi 8-bit aesthetic.
- Posterizing after a Blur gives clean cel-shaded regions.

**Works well with:** [Webcam](./inputs.md#webcam), [Pixelate FX](#pixelate-fx), [Blur](#blur), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-posterize` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, posterize, quantize, banding, effect, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_levels` | `number` | Levels |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_levels` | `slider` | `4` | 2 – 16, step 1 | Levels |

---

## RGB Shift FX

Chromatic aberration — separates the red/green/blue channels.

### Info

Offsets the red and blue channels in opposite directions for a chromatic-aberration / VHS look. Amount sets the separation distance; Angle sets the direction.

**Tips:**
- A small Amount (0.005–0.02) reads as a subtle lens fringe; large values look broken/glitchy.
- Animate Angle with a Time node for a swirling color split.

**Works well with:** [Webcam](./inputs.md#webcam), [Glitch FX](#glitch-fx), [Blend](#blend), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-rgb-shift` |
| **Icon** | `shuffle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, rgb shift, chromatic aberration, effect, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_amount` | `number` | Amount |
| `u_angle` | `number` | Angle |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_amount` | `slider` | `0.01` | 0 – 0.1, step 0.001 | Amount |
| `u_angle` | `slider` | `0` | 0 – 6.28, step 0.01 | Angle |

---

## Scanlines FX

CRT-style horizontal scanlines with optional roll.

### Info

Darkens alternating horizontal lines for a CRT / broadcast look. Lines sets the density, Intensity the contrast, and Scroll rolls the lines up or down.

**Tips:**
- Pair with RGB Shift and Vignette for a full retro-TV chain.
- A small non-zero Scroll adds subtle life; large values look like a vertical-hold glitch.

**Works well with:** [Webcam](./inputs.md#webcam), [RGB Shift FX](#rgb-shift-fx), [Shader](#shader), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-scanlines` |
| **Icon** | `tv` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, scanlines, crt, retro, effect, video, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_count` | `number` | Lines |
| `u_intensity` | `number` | Intensity |
| `u_speed` | `number` | Scroll |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_count` | `slider` | `240` | 20 – 800, step 1 | Lines |
| `u_intensity` | `slider` | `0.4` | 0 – 1, step 0.01 | Intensity |
| `u_speed` | `slider` | `0` | -5 – 5, step 0.1 | Scroll |

---

## Shader

Custom GLSL shader with dynamic uniform inputs. Uniforms in your code automatically become input ports.

### Info

Runs custom GLSL fragment shaders with automatic uniform detection. Declared uniforms become input ports so other nodes can feed values into the shader. Includes Shadertoy compatibility mode and a library of built-in presets for common effects and generators.

**Tips:**
- Start with a preset and modify the code to learn how the uniform-to-port system works.
- Disable Shadertoy mode if you want to write standard WebGL shaders with your own varying setup.
- iChannel0 to iChannel3 are always available, and iMouse follows a drag on Main Output's preview (Shadertoy's format).
- Connect a time node to a float uniform for animations that stay in sync with the rest of your flow.

**Works well with:** [Time](./timing.md#time), [LFO](./timing.md#lfo), [Webcam](./inputs.md#webcam), [Blend](#blend), [Texture Display](#texture-display)

| Property | Value |
|----------|-------|
| **ID** | `shader` |
| **Icon** | `code` |
| **Version** | 3.0.0 |
| **Platforms** | web, electron |
| **Tags** | shader, glsl, fragment, generator, procedural, noise, plasma, glitch, kaleidoscope, voronoi, chromatic aberration, pixelate, effect, shadertoy |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `iChannel0` | `texture` | Channel 0 |
| `iChannel1` | `texture` | Channel 1 |
| `iChannel2` | `texture` | Channel 2 |
| `iChannel3` | `texture` | Channel 3 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `preset` | `select` | `custom` | `custom`, `gradient`, `noise`, `plasma`, `circles`, `waves`, `voronoi`, `chromatic-aberration`, … (22) | Preset |
| `code` | `code` | *(code, 10 lines)* |  | Fragment Shader |
| `vertexCode` | `code` | `""` |  | Vertex Shader (optional) |
| `shadertoy` | `toggle` | `true` |  | Shadertoy Mode |

<!-- notes: shader -->
### Built-in Presets
- **Generators**: gradient, noise, plasma, circles, waves, voronoi
- **Effects**: chromatic-aberration, pixelate, vignette, glitch, edge-detect, kaleidoscope
- **Utility**: solid-color, uv-debug, passthrough
- **Artistic**: watercolor, halftone

### Implementation
Uses Three.js `ShaderMaterial` for WebGL rendering:
1. Parses GLSL code for `uniform` declarations
2. Generates dynamic input ports for user-defined uniforms
3. Provides Shadertoy-compatible built-in uniforms:
   - `iTime`: Time in seconds
   - `iResolution`: Output resolution
   - `iMouse`: Mouse position
   - `iChannel0-3`: Texture inputs

### Dynamic Uniform Detection
```glsl
uniform float u_brightness;  // -> creates number input
uniform vec3 u_color;        // -> creates data input
uniform sampler2D u_image;   // -> creates texture input
```
<!-- /notes -->

---

## Shape Texture

A circle, rectangle, polygon or ring on a background, with soft edges.

### Info

Draws one shape: a circle, rectangle, regular polygon or ring, sized, rotated and placed anywhere, with a soft edge. Handy as a mask, a spotlight, or a beat-reactive graphic.

**Tips:**
- Wire a kick envelope into Size for a shape that pulses with the beat.
- Use it as a mask: Blend two images in Multiply mode with the shape.

**Works well with:** [Blend](#blend), [Envelope Editor](./audio.md#envelope-editor), [Feedback FX](#feedback-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `shape-texture` |
| **Icon** | `shapes` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | shape, circle, rectangle, polygon, ring, mask, rectangle top, circle top, generator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `u_size` | `number` | Size |
| `u_sides` | `number` | Sides |
| `u_thickness` | `number` | Ring width |
| `u_softness` | `number` | Softness |
| `u_rotation` | `number` | Rotation (°) |
| `u_pos_x` | `number` | Position X |
| `u_pos_y` | `number` | Position Y |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_shape` | `select` | `circle` | `circle`, `rectangle`, `polygon`, `ring` | Shape |
| `u_size` | `slider` | `0.3` | 0 – 1, step 0.005 | Size |
| `u_sides` | `slider` | `6` | 3 – 12, step 1 | Sides Shown when `u_shape` is `polygon`. |
| `u_thickness` | `slider` | `0.05` | 0.005 – 0.5, step 0.005 | Ring width Shown when `u_shape` is `ring`. |
| `u_softness` | `slider` | `0.005` | 0 – 0.2, step 0.001 | Softness |
| `u_rotation` | `slider` | `0` | 0 – 360, step 1 | Rotation (°) |
| `u_pos_x` | `slider` | `0.5` | 0 – 1, step 0.005 | Position X |
| `u_pos_y` | `slider` | `0.5` | 0 – 1, step 0.005 | Position Y |
| `u_fill_color` | `color` | `[1,1,1]` |  | Colour |
| `u_bg_color` | `color` | `[0,0,0]` |  | Background colour |
| `width` | `number` | `1280` | 16 – 4096, step 1 | Width (px): Output width in pixels |
| `height` | `number` | `720` | 16 – 4096, step 1 | Height (px): Output height in pixels |

---

## Snapshot

Latch and hold a still frame from any texture feed on trigger

### Info

Captures and holds a still frame from any texture input. On each trigger pulse it latches the current source frame and keeps emitting it until the next capture. Enable Continuous to pass frames through live. Outputs the held texture, raw image data, and dimensions.

**Tips:**
- Wire any texture-producing node (shader, webcam, video) into Source and a trigger into Capture.
- Use the Captured output to chain actions that should run only when a new frame is latched.
- Continuous mode turns this into a mirror/passthrough; leave it off to freeze on demand.

**Works well with:** [Webcam](./inputs.md#webcam), [Shader](#shader), [Interval](./timing.md#interval), [Detect Objects (Live)](./ai.md#detect-objects-live), [Blend](#blend)

| Property | Value |
|----------|-------|
| **ID** | `snapshot` |
| **Icon** | `camera` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | snapshot, still, capture, freeze, hold, latch, frame |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `trigger` | `trigger` | Capture |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `imageData` | `data` | Image Data |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `captured` | `trigger` | Captured |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `continuous` | `toggle` | `false` |  | Continuous: Capture every frame instead of only on trigger |
| `mirror` | `toggle` | `false` |  | Mirror |

---

## Test Pattern

A grid, colour bars or circles with a centre cross, for lining up projectors and checking a chain.

### Info

Draws an alignment pattern: a pixel grid, colour bars or concentric circles, always with a centre cross and a border. The moving line shows the chain is updating every frame.

**Tips:**
- Send it to an output window to line up a projector before the show.
- Put it through an effect to see exactly what the effect does to straight lines.

**Works well with:** [Main Output](./outputs.md#main-output), [Lens FX](#lens-fx), [Transform 2D](#transform-2d), [Crop FX](#crop-fx)

| Property | Value |
|----------|-------|
| **ID** | `test-pattern` |
| **Icon** | `grid-2x2-check` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | test pattern, test top, calibration, grid, color bars, alignment, projector, smpte, generator |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `u_cell` | `number` | Cell size (px) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_pattern` | `select` | `grid` | `grid`, `bars`, `circles` | Pattern |
| `u_cell` | `slider` | `64` | 8 – 512, step 1 | Cell size (px) |
| `u_moving` | `toggle` | `true` |  | Moving line |
| `width` | `number` | `1280` | 16 – 4096, step 1 | Width (px): Output width in pixels |
| `height` | `number` | `720` | 16 – 4096, step 1 | Height (px): Output height in pixels |

---

## Text Overlay

Draw text and live numbers over a texture: scores, captions, titles

### Info

Draws text over the Source texture (or over black when unwired). {value} and {value2} in the text are replaced by the Value inputs, so “SCORE {value}” with a Counter wired in becomes a live score. A Subtitle input adds a smaller second line, and Text wired in replaces the Text control.

**Tips:**
- Put it last before Main Output so the text sits on top of everything.
- Center position with a big size makes a title or GAME OVER screen.
- Numbers are rounded to Number Decimals.

**Works well with:** [Render 3D](./3d.md#render-3d), [Counter](./code.md#counter), [Main Output](./outputs.md#main-output), [Webcam](./inputs.md#webcam), [Template](./code.md#template)

| Property | Value |
|----------|-------|
| **ID** | `text-overlay` |
| **Icon** | `type` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | text, overlay, hud, score, caption, title, label, type |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `text` | `string` | Text |
| `value` | `any` | Value |
| `value2` | `any` | Value 2 |
| `subtitle` | `string` | Subtitle |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `text` | `text` | `SCORE {value}` |  | Text |
| `subtitle` | `text` | `""` |  | Subtitle |
| `position` | `select` | `top-left` | `top-left`, `top`, `top-right`, `center`, `bottom-left`, `bottom`, `bottom-right` | Position |
| `size` | `number` | `36` | 8 – 300, step 1 | Size |
| `font` | `select` | `mono` | `mono`, `sans`, `serif` | Font |
| `color` | `color` | `#ffffff` |  | Color |
| `glow` | `color` | `#00e5ff` |  | Glow |
| `glowAmount` | `slider` | `0.6` | 0 – 1, step 0.05 | Glow Amount |
| `box` | `toggle` | `false` |  | Backing Box |
| `decimals` | `number` | `0` | 0 – 6, step 1 | Number Decimals |

---

## Texture Display

Display texture on canvas

### Info

Renders an input texture directly onto a visible canvas in the node. This is the simplest way to preview any texture output without routing it to the main output. It has no controls and no outputs.

**Tips:**
- Place one after each major processing step to visually debug your texture pipeline.
- This node does not pass the texture through, so branch the connection if you also need to continue the chain.
- Use it alongside the main-output node to compare intermediate results with the final render.

**Works well with:** [Shader](#shader), [Blend](#blend), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output), [Color Correction](#color-correction)

| Property | Value |
|----------|-------|
| **ID** | `texture-display` |
| **Icon** | `monitor` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | texture display, preview, view, monitor, output, screen, display |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Outputs

None.

### Controls

None.

<!-- notes: texture-display -->
### Implementation
Renders the input texture to the node's preview area. Used for debugging/monitoring visual pipelines.
<!-- /notes -->

---

## Threshold FX

Splits the image into bright and dark on the GPU, with an adjustable soft edge.

### Info

Turns pixels brighter than Threshold white and the rest black, with Softness blurring the boundary. Keep colour shows the original colours in the bright areas instead of white. It runs on the GPU every frame; use CV Threshold when you need OpenCV's exact methods.

**Tips:**
- Feed the result into Blend as a mask, or into Blob Track to find shapes.
- Wire an LFO into Threshold to sweep a moving contour through the image.

**Works well with:** [Webcam](./inputs.md#webcam), [Blend](#blend), [Blob Tracker](#blob-tracker), [CV Threshold](./opencv.md#cv-threshold)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-threshold` |
| **Icon** | `contrast` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, threshold, threshold top, binarize, mask, black and white, matte, jit.op, cv |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_threshold` | `number` | Threshold |
| `u_softness` | `number` | Softness |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_threshold` | `slider` | `0.5` | 0 – 1, step 0.005 | Threshold |
| `u_softness` | `slider` | `0.02` | 0 – 0.5, step 0.005 | Softness |
| `u_invert` | `toggle` | `false` |  | Invert |
| `u_keep_color` | `toggle` | `false` |  | Keep colour |

---

## Tile FX

Repeats the image in a grid, optionally mirroring every other tile.

### Info

Repeats the source Across × Down times. Mirror tiles flips every other one so the edges meet seamlessly, like a kaleidoscope on a grid.

**Tips:**
- Mirror tiles with a moving source makes a seamless wallpaper.
- Wire a counter into Across for a grid that grows on each beat.

**Works well with:** [Kaleidoscope FX](#kaleidoscope-fx), [Mirror FX](#mirror-fx), [Shader](#shader), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-tile` |
| **Icon** | `grid-3x3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, tile, tile top, repeat, grid, wallpaper, jit.repos, pattern, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_count_x` | `number` | Across |
| `u_count_y` | `number` | Down |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_count_x` | `slider` | `3` | 1 – 16, step 1 | Across |
| `u_count_y` | `slider` | `3` | 1 – 16, step 1 | Down |
| `u_mirror` | `toggle` | `false` |  | Mirror tiles |

---

## Tilt-Shift FX

Keeps a horizontal band sharp and blurs above and below, so scenes look like miniatures.

### Info

Blurs more the further a pixel is from the Focus height, keeping a Sharp band in the middle. A touch of extra Saturation completes the toy-model look.

**Tips:**
- Works best on footage seen from above, like streets or crowds.
- Animate Focus height slowly to rack focus up and down the frame.

**Works well with:** [Video Player](#video-player), [Webcam](./inputs.md#webcam), [Levels FX](#levels-fx), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-tilt-shift` |
| **Icon** | `focus` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, tilt shift, miniature, depth of field, bokeh, blur top, focus, jit.fx, photo |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_focus` | `number` | Focus height |
| `u_width` | `number` | Sharp band |
| `u_blur` | `number` | Blur (px) |
| `u_saturation` | `number` | Saturation |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_focus` | `slider` | `0.5` | 0 – 1, step 0.005 | Focus height |
| `u_width` | `slider` | `0.15` | 0 – 0.5, step 0.005 | Sharp band |
| `u_blur` | `slider` | `8` | 0 – 24, step 0.5 | Blur (px) |
| `u_saturation` | `slider` | `1.2` | 0 – 2, step 0.01 | Saturation |

---

## Tracking Overlay

Draws hand, body or face tracking over the video as a styled overlay (tech HUD, neon, dots)

### Info

Turns tracking data into the overlay look from hand-tracking and body-tracking videos: a skeleton of thin lines with small square joints, a bracketed box tagged with what it is and where, live fingertip coordinates, and a web of lines between all fingertips. Wire a Webcam texture into Source and the Landmarks output of MediaPipe Hand, Pose or Face into Landmarks; it recognises which one it got. Label and Note print big next to the box, for showing the note a gesture plays.

**Tips:**
- Wire MediaPipe Hand → All Hands into Landmarks to draw both hands and web them together.
- Use a second tracker (Pose or Face) on Landmarks 2 to layer body and hands.
- Neon looks best with Dim Video around 0.5; Tech HUD with a white Color and a bright Accent.

**Works well with:** [Hand Tracking](./ai.md#hand-tracking), [Pose Estimation](./ai.md#pose-estimation), [Face Mesh](./ai.md#face-mesh), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output), [Blob Tracker](#blob-tracker)

| Property | Value |
|----------|-------|
| **ID** | `tracking-overlay` |
| **Icon** | `scan-face` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | overlay, hud, tracking, skeleton, hand, pose, face, landmarks, mediapipe, touchdesigner |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `landmarks` | `data` | Landmarks |
| `landmarks2` | `data` | Landmarks 2 |
| `label` | `string` | Label |
| `note` | `number` | Note (shown as C4…) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `style` | `select` | `tech` | `tech`, `neon`, `dots` | Style |
| `color` | `color` | `#ffffff` |  | Color |
| `accent` | `color` | `#00ffcc` |  | Accent |
| `showBox` | `toggle` | `true` |  | Bracket Box + Tag |
| `showCoords` | `toggle` | `true` |  | Fingertip Coordinates |
| `web` | `toggle` | `true` |  | Fingertip Web |
| `lineWidth` | `slider` | `1.5` | 0.5 – 6, step 0.5 | Line Width |
| `dim` | `slider` | `0.25` | 0 – 1, step 0.05 | Dim Video |
| `strings` | `number` | `0` | 0 – 48, step 1 | Guide Strings: Horizontal lines across the video, like harp strings, so you can see where each note is (0 = off). |
| `stringsTop` | `slider` | `0.15` | 0 – 1, step 0.01 | Strings Top |
| `stringsBottom` | `slider` | `0.85` | 0 – 1, step 0.01 | Strings Bottom |

---

## Transform 2D

Apply 2D transforms (scale, rotate, translate)

### Info

Applies scale, rotation, and translation transforms to a texture. All parameters accept external inputs so they can be animated. This is the standard way to reposition or resize a texture layer before blending or display.

**Tips:**
- Drive the rotation input with an LFO for a continuously spinning texture effect.
- Scale values below 1.0 shrink the texture, revealing the border; combine with blend to composite over a background.
- Translation values are normalized, so 0.5 moves the texture halfway across the frame.

**Works well with:** [Blend](#blend), [Shader](#shader), [LFO](./timing.md#lfo), [Webcam](./inputs.md#webcam), [Displacement](#displacement)

| Property | Value |
|----------|-------|
| **ID** | `transform-2d` |
| **Icon** | `move-3d` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | transform, transform 2d, scale, rotate, translate, move, position, pan, zoom, flip |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `scaleX` | `number` | Scale X |
| `scaleY` | `number` | Scale Y |
| `rotate` | `number` | Rotation |
| `translateX` | `number` | Translate X |
| `translateY` | `number` | Translate Y |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `scaleX` | `slider` | `1` | 0.1 – 5, step 0.01 | Scale X |
| `scaleY` | `slider` | `1` | 0.1 – 5, step 0.01 | Scale Y |
| `rotate` | `slider` | `0` | -180 – 180, step 1 | Rotation |
| `translateX` | `slider` | `0` | -1 – 1, step 0.01 | Translate X |
| `translateY` | `slider` | `0` | -1 – 1, step 0.01 | Translate Y |

---

## Video Player

Play video from URL or file

### Info

Plays a video file from a URL and outputs its frames as a texture. Provides playback controls including play, pause, seek, loop, and playback rate. Also outputs current time, duration, and a normalized progress value.

**Tips:**
- Use the progress output (0 to 1) with map-range to sync other parameters to the video timeline.
- Set loop to true and connect a metronome to the seek input to create rhythmic video scrubbing.
- The video element output can be shared with other nodes that accept raw video for additional processing.

**Works well with:** [Blend](#blend), [Shader](#shader), [Color Correction](#color-correction), [Metronome](./timing.md#metronome), [Texture Display](#texture-display)

| Property | Value |
|----------|-------|
| **ID** | `video-player` |
| **Icon** | `play-circle` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | video, player, movie, clip, footage, playback, source, file |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL |
| `play` | `trigger` | Play |
| `pause` | `trigger` | Pause |
| `seek` | `number` | Seek (s) |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `video` | `video` | Video Element |
| `playing` | `boolean` | Playing |
| `time` | `number` | Current Time |
| `duration` | `number` | Duration |
| `progress` | `number` | Progress (0-1) |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `url` | `text` | `""` |  | Video URL |
| `autoplay` | `toggle` | `false` |  | Autoplay |
| `loop` | `toggle` | `true` |  | Loop |
| `playbackRate` | `number` | `1` | 0.25 – 4, step 0.25 | Playback Rate |
| `volume` | `slider` | `0.5` | 0 – 1, step 0.01 | Volume |

---

## Webcam Snapshot

Capture snapshots from webcam on trigger

### Info

Captures a single still frame from the webcam each time it receives a trigger. Unlike the continuous webcam node, this only updates on demand. Outputs the captured texture, raw image data, and dimensions.

**Tips:**
- Connect an interval node to the trigger input to capture frames at a controlled rate lower than full video.
- Use the captured trigger output to chain actions that should happen only after a new frame is taken.
- The imageData output carries raw pixel data suitable for analysis nodes or the function node.

**Works well with:** [Interval](./timing.md#interval), [Blend](#blend), [Shader](#shader), [Start](./timing.md#start), [Color Correction](#color-correction)

| Property | Value |
|----------|-------|
| **ID** | `webcam-snapshot` |
| **Icon** | `camera` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | webcam snapshot, snapshot, still, capture, freeze, photo, camera |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `trigger` | `trigger` | Capture |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `imageData` | `data` | Image Data |
| `width` | `number` | Width |
| `height` | `number` | Height |
| `captured` | `trigger` | Captured |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `device` | `select` | `default` |  | Camera |
| `resolution` | `select` | `720p` | `480p`, `720p`, `1080p` | Resolution |
| `mirror` | `toggle` | `false` |  | Mirror |

<!-- notes: webcam-snapshot -->
### Implementation
Maintains a hidden video stream. On trigger, draws current frame to canvas and creates texture/imageData from it.
<!-- /notes -->

---

## Zoom Blur FX

Streaks the image outward from a point, like zooming during a long exposure.

### Info

Averages samples along lines from Centre outward, so the image streaks away from that point. Strength sets the streak length.

**Tips:**
- Wire a kick envelope into Strength for a punch on every beat.
- Move Centre to follow a tracked point, such as a hand from MediaPipe.

**Works well with:** [Envelope Editor](./audio.md#envelope-editor), [Feedback FX](#feedback-fx), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `image-fx-zoom-blur` |
| **Icon** | `zoom-in` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | fx, zoom blur, radial blur, blur top, speed, motion blur, warp, jit.fx, vj |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_strength` | `number` | Strength |
| `u_center_x` | `number` | Centre X |
| `u_center_y` | `number` | Centre Y |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_strength` | `slider` | `0.15` | 0 – 0.6, step 0.005 | Strength |
| `u_center_x` | `slider` | `0.5` | 0 – 1, step 0.005 | Centre X |
| `u_center_y` | `slider` | `0.5` | 0 – 1, step 0.005 | Centre Y |

---
<!-- END GENERATED NODES -->

## Rendering Architecture

The visual system uses Three.js for all GPU rendering operations:

### Texture Pipeline

```
┌─────────────────────────────────────────────────────────────────┐
│                    ThreeShaderRenderer                          │
├─────────────────────────────────────────────────────────────────┤
│ • Manages WebGLRenderer and WebGLRenderTargets                  │
│ • Compiles GLSL shaders to Three.js ShaderMaterial              │
│ • Renders shaders to render targets (THREE.Texture output)      │
│ • Provides renderToCanvas() for GPU → 2D canvas display         │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│                    ExecutionEngine                               │
├─────────────────────────────────────────────────────────────────┤
│ • Stores node outputs in nodeOutputs Map<nodeId, Map<port, val>>│
│ • THREE.Texture objects stored directly (not converted)         │
│ • Provides getNodeTexture() for direct texture access           │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────┐
│              MainOutputNode / TexturePreview                     │
├─────────────────────────────────────────────────────────────────┤
│ • Gets texture directly from ExecutionEngine                    │
│ • Uses ThreeShaderRenderer.renderToCanvas() for display         │
│ • Bypasses Vue reactivity (which loses texture identity)        │
└─────────────────────────────────────────────────────────────────┘
```

### Key Services

| Service | Location | Purpose |
|---------|----------|---------|
| `ThreeShaderRenderer` | `services/visual/ThreeShaderRenderer.ts` | GLSL shader compilation and rendering |
| `ThreeRenderer` | `services/visual/ThreeRenderer.ts` | 3D scene rendering |
| `UnifiedRenderer` | `services/visual/UnifiedRenderer.ts` | PixiJS 8 + Three.js shared context (future) |
| `TextureBridge` | `services/visual/TextureBridge.ts` | Texture format conversion (future) |

### Interop Scenarios

All visual pipelines ultimately output `THREE.Texture`:

1. **Shader → OUTPUT**: ShaderMaterial renders to WebGLRenderTarget → texture output
2. **Webcam → Shader → OUTPUT**: VideoTexture → shader iChannel0 input → processed output
3. **3D → Shader → OUTPUT**: ThreeRenderer scene → render target texture → shader input
4. **Multi-shader chains**: Shader A output → Shader B iChannel0 → final output
