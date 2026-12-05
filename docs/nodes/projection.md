# Projection Mapping Category

> Projection Mapping nodes in LATCH.

**Category Color:** `#A16207`
**Icon:** `(props, { slots }) => vue.h(
    Icon,
    {
      ...props,
      icon
    },
    slots.default ? { default: slots.default } : void 0
  )`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Corner Pin

Fits an image onto a surface at an angle by moving its four corners: projection mapping.

### Info

Moves the four corners of an image so it lands square on a surface the projector hits at an angle: a wall, a box face, a screen hung crooked. Put it last before an Output Window on the projector, turn on Edit, and drag the round handles on the projected image itself (or on Main Output's preview) until the edges meet the surface. The corners are saved with the flow; Reset corners puts them back. Outside the four corners the output is black.

**Tips:**
- Keep Corner Pin as the last node before the output: the handles land where you drag only when its image fills the window.
- Turn Edit off before the show; the grid and handles are drawn into the image itself.
- One Corner Pin per surface: feed several from the same source, Blend them together, and send that to the projector.
- The corners can be typed in too, from 0 to 1 across and up the output.

**Works well with:** [Output Window](./outputs.md#output-window), [Edge Blend](#edge-blend), [Mesh Warp](#mesh-warp), [Blend](./visual.md#blend), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `corner-pin` |
| **Icon** | `scan` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | projection mapping, corner pin, keystone, perspective, warp, projector, mapping, quad warp, four corner, homography, installation, vj, output |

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
| `edit` | `toggle` | `false` |  | Edit: Show handles on the output and drag them there to move the corners |
| `blX` | `number` | `0` | -1 – 2, step 0.001 | Bottom Left X: 0 is the left edge of the output, 1 the right |
| `blY` | `number` | `0` | -1 – 2, step 0.001 | Bottom Left Y: 0 is the bottom of the output, 1 the top |
| `brX` | `number` | `1` | -1 – 2, step 0.001 | Bottom Right X: 0 is the left edge of the output, 1 the right |
| `brY` | `number` | `0` | -1 – 2, step 0.001 | Bottom Right Y: 0 is the bottom of the output, 1 the top |
| `trX` | `number` | `1` | -1 – 2, step 0.001 | Top Right X: 0 is the left edge of the output, 1 the right |
| `trY` | `number` | `1` | -1 – 2, step 0.001 | Top Right Y: 0 is the bottom of the output, 1 the top |
| `tlX` | `number` | `0` | -1 – 2, step 0.001 | Top Left X: 0 is the left edge of the output, 1 the right |
| `tlY` | `number` | `1` | -1 – 2, step 0.001 | Top Left Y: 0 is the bottom of the output, 1 the top |

---

## Edge Blend

Fades the edges where two projectors overlap, so the overlap is no brighter than the rest.

### Info

Two projectors side by side are overlapped a little so there is no seam, but where they overlap the light adds up into a bright band. Edge Blend fades each projector's image across the overlap so the two add up to even brightness. Set the width of the overlap on the edges that overlap (Right on the left projector, Left on the right one), as a share of the image. Curve sets how soft the fade is, and Gamma matches the projectors.

**Tips:**
- Send the left half of the picture (Crop FX) through an Edge Blend with Right set, the right half through one with Left set, each to its own Output Window.
- The overlap on both projectors must be the same width for the light to add up evenly.
- If the overlap still looks bright, raise Gamma a little; if it looks dark, lower it.
- Put Corner Pin after it to line the overlaps up on the wall.

**Works well with:** [Output Window](./outputs.md#output-window), [Corner Pin](#corner-pin), [Crop FX](./visual.md#crop-fx)

| Property | Value |
|----------|-------|
| **ID** | `edge-blend` |
| **Icon** | `blend` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | edge blend, edge blending, projector, projection mapping, overlap, soft edge, multi projector, panorama, installation, output |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `source` | `texture` | Source |
| `u_left` | `number` | Left |
| `u_right` | `number` | Right |
| `u_top` | `number` | Top |
| `u_bottom` | `number` | Bottom |
| `u_curve` | `number` | Curve |
| `u_gamma` | `number` | Gamma |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `u_left` | `slider` | `0` | 0 – 0.5, step 0.005 | Left |
| `u_right` | `slider` | `0.15` | 0 – 0.5, step 0.005 | Right |
| `u_top` | `slider` | `0` | 0 – 0.5, step 0.005 | Top |
| `u_bottom` | `slider` | `0` | 0 – 0.5, step 0.005 | Bottom |
| `u_curve` | `slider` | `2` | 1 – 6, step 0.1 | Curve |
| `u_gamma` | `slider` | `2.2` | 1 – 3, step 0.05 | Gamma |

---

## Mesh Warp

Bends an image onto a curved or uneven surface by dragging the points of a grid: projection mapping.

### Info

Lays a grid over the image and lets you drag its points, so the picture bends to fit a curved or uneven surface: a column, a corner, a dome, a sculpture. Put it last before an Output Window on the projector, turn on Edit, and drag the round handles on the projected image itself (or on Main Output's preview). Grid sets how many points there are along each side; changing it keeps the shape you have made. The points are saved with the flow; Reset grid flattens it again.

**Tips:**
- Start with Corner Pin to square the image up, then a Mesh Warp after it for the curves.
- Fewer points bend more smoothly; add more only where the surface needs them.
- Turn Edit off before the show; the grid and handles are drawn into the image itself.

**Works well with:** [Output Window](./outputs.md#output-window), [Corner Pin](#corner-pin), [Edge Blend](#edge-blend), [Main Output](./outputs.md#main-output)

| Property | Value |
|----------|-------|
| **ID** | `mesh-warp` |
| **Icon** | `grid-3x3` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | projection mapping, mesh warp, grid warp, warp, bezier warp, curved surface, dome, column, projector, mapping, installation, vj, output |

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
| `edit` | `toggle` | `false` |  | Edit: Show the grid on the output and drag its points there |
| `grid` | `select` | `3` | `2`, `3`, `4`, `5` | Grid: Points along each side; changing it keeps the shape |

---
<!-- END GENERATED NODES -->
