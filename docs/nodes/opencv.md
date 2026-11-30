# OpenCV Category

> Classic computer vision with OpenCV.js in a worker: grayscale, thresholds, edges, corners, contours and morphology.

**Category Color:** Fuchsia (`#D946EF`)
**Icon:** `scan-eye`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## CV Background Subtraction

Isolate moving foreground from a static background (OpenCV.js MOG2)

### Info

Learns the static background of a feed over time (OpenCV.js MOG2, CPU) and outputs a white-on-black mask of the moving foreground, plus the foreground pixel ratio for reacting to overall motion. Keep the camera still so only moving subjects light up. The subtractor adapts continuously — History sets how fast it forgets.

**Tips:**
- Hold the source steady; the model needs a few seconds to learn the background.
- Lower Sensitivity (varThreshold) to catch subtler motion at the cost of more noise.
- Drive a gate/envelope from the Foreground output to trigger on movement; pair with CV Morphology to clean the mask.

**Works well with:** [Webcam](./inputs.md#webcam), [CV Morphology](#cv-morphology), [CV Contours](#cv-contours), [Main Output](./outputs.md#main-output), [Gate](./logic.md#gate)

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

**Works well with:** [CV Canny Edges](#cv-canny-edges), [CV Threshold](#cv-threshold), [Webcam](./inputs.md#webcam), [Main Output](./outputs.md#main-output)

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

## CV Canny Edges

Detect edges with the OpenCV.js Canny detector

### Info

Runs the Canny edge detector (OpenCV.js, CPU) and outputs a white-on-black edge texture. The low/high thresholds control the hysteresis: lower values find more edges.

**Tips:**
- Keep the high threshold roughly 2-3x the low threshold for clean edges.
- Feed a blurred source (CV Blur) first to suppress noise edges.

**Works well with:** [CV Blur](#cv-blur), [CV Grayscale](#cv-grayscale), [CV Contours](#cv-contours), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-canny` |
| **Icon** | `activity` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, canny, edges, edge detection, outline, vision |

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
| `lowThreshold` | `slider` | `50` | 0 – 255, step 1 | Low Threshold |
| `highThreshold` | `slider` | `150` | 0 – 255, step 1 | High Threshold |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## CV Contours

Find and draw contours, with bounding-box data output

### Info

Thresholds the source, finds external contours (OpenCV.js, CPU), and draws them over the original frame. Outputs the annotated texture plus a list of contour bounding boxes and areas, filtered by Min Area to drop noise.

**Tips:**
- Raise Min Area to ignore small noise blobs.
- Feed a clean binary mask (CV Threshold + CV Morphology) for the best contours.

**Works well with:** [CV Threshold](#cv-threshold), [CV Morphology](#cv-morphology), [CV Canny Edges](#cv-canny-edges), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-contours` |
| **Icon** | `git-branch` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, contours, shapes, blobs, outline, bounding box, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `contours` | `data` | Contours |
| `count` | `number` | Count |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `threshold` | `slider` | `127` | 0 – 255, step 1 | Threshold |
| `minArea` | `number` | `100` | 0 – 100000 | Min Area |
| `color` | `color` | `#00ff00` |  | Outline Color |
| `lineWidth` | `slider` | `2` | 1 – 8, step 1 | Line Width |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## CV Corners

Detect and mark Shi-Tomasi corner features with OpenCV.js

### Info

Finds strong corner features (OpenCV.js Shi-Tomasi goodFeaturesToTrack, CPU) and draws a marker on each over the source frame. Outputs the annotated texture plus the corner count. Useful for tracking, motion analysis, or reactive visuals that respond to scene detail.

**Tips:**
- Lower Quality to accept weaker corners (more points); raise it for only the strongest.
- Increase Min Distance to spread markers out and avoid clusters.
- Drive visuals from the Count output to react to how much detail/texture is in the scene.

**Works well with:** [Webcam](./inputs.md#webcam), [CV Blur](#cv-blur), [CV Optical Flow](#cv-optical-flow), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-corners` |
| **Icon** | `crosshair` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, corners, features, shi-tomasi, keypoints, tracking, vision |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |
| `count` | `number` | Count |
| `loading` | `boolean` | Loading |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `maxCorners` | `slider` | `100` | 1 – 1000, step 1 | Max Corners |
| `quality` | `slider` | `0.01` | 0.001 – 0.5, step 0.001 | Quality |
| `minDistance` | `slider` | `10` | 1 – 100, step 1 | Min Distance |
| `radius` | `slider` | `4` | 1 – 20, step 1 | Marker Radius |
| `color` | `color` | `#ff3030` |  | Marker Color |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## CV Grayscale

Convert a feed to grayscale with OpenCV.js

### Info

Converts the source frame to grayscale using OpenCV.js (WASM, CPU). OpenCV downloads from a CDN on first use. Frame Interval throttles processing to skip frames on heavy feeds.

**Tips:**
- Raise Frame Interval if a large live feed stutters.

**Works well with:** [Webcam](./inputs.md#webcam), [CV Canny Edges](#cv-canny-edges), [CV Threshold](#cv-threshold), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-grayscale` |
| **Icon** | `contrast` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, grayscale, mono, desaturate, vision |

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
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---

## CV Morphology

Erode, dilate, open, or close with OpenCV.js

### Info

Applies a morphological operation (OpenCV.js, CPU). Erode shrinks bright regions, Dilate grows them, Open removes small specks, Close fills small holes, and Gradient outlines shapes. Best applied to a thresholded/binary mask.

**Tips:**
- Open then Close is a common way to clean a binary mask.
- Pair with CV Threshold to refine a mask before finding contours.

**Works well with:** [CV Threshold](#cv-threshold), [CV Contours](#cv-contours), [CV Canny Edges](#cv-canny-edges), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-morphology` |
| **Icon** | `maximize` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, morphology, erode, dilate, open, close, mask, vision |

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
| `operation` | `select` | `dilate` | `erode`, `dilate`, `open`, `close`, `gradient` | Operation |
| `kernel` | `slider` | `3` | 1 – 31, step 2 | Kernel Size |
| `iterations` | `number` | `1` | 1 – 10 | Iterations |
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

## CV Threshold

Binarize a feed with fixed, Otsu, or adaptive thresholding

### Info

Converts the source to grayscale and binarizes it (OpenCV.js, CPU). Fixed uses a manual cutoff, Otsu picks the cutoff automatically, and Adaptive computes a local threshold per region — best for uneven lighting.

**Tips:**
- Use Adaptive mode for documents or scenes with uneven lighting.
- Enable Invert to swap foreground/background for masking.

**Works well with:** [CV Contours](#cv-contours), [CV Morphology](#cv-morphology), [CV Grayscale](#cv-grayscale), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `cv-threshold` |
| **Icon** | `sliders` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | opencv, cv, threshold, binary, otsu, adaptive, mask, vision |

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
| `mode` | `select` | `binary` | `binary`, `otsu`, `adaptive` | Mode |
| `threshold` | `slider` | `127` | 0 – 255, step 1 | Threshold Shown when `mode` is `binary`. |
| `blockSize` | `number` | `11` | 3 – 99 | Block Size Shown when `mode` is `adaptive`. |
| `c` | `number` | `2` | -20 – 20 | Constant Shown when `mode` is `adaptive`. |
| `invert` | `toggle` | `false` |  | Invert |
| `interval` | `number` | `2` | 1 – 60 | Frame Interval |

---
<!-- END GENERATED NODES -->
