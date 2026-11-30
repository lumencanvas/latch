# Outputs Category

> Final output and display nodes in LATCH.

**Category Color:** Blue (`#3B82F6`)
**Icon:** `upload`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Main Output

Final output viewer with large preview

### Info

Displays the final texture output as a large preview. Use this as the terminal node in any visual pipeline to see what your flow produces. Every flow that generates visuals should end with one of these.

**Tips:**
- Only one Main Output is needed per flow since additional instances will overwrite each other.
- Connect a blend node before this to layer multiple texture sources together.
- Drag or touch the preview to steer shaders: it feeds iMouse in Shadertoy's format. Move the node by its header.
- For an installation, turn on Keep screen awake (the sun button under the preview) so the display doesn't sleep while the flow plays.

**Works well with:** [Shader](./visual.md#shader), [Blend](./visual.md#blend), [Webcam](./inputs.md#webcam), [Texture Display](./visual.md#texture-display), [Render 3D](./3d.md#render-3d)

| Property | Value |
|----------|-------|
| **ID** | `main-output` |
| **Icon** | `monitor-play` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | main output, output, screen, projector, display, render, final, master, preview |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `texture` | `texture` | Texture |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `keepAwake` | `toggle` | `false` |  | Keep screen awake: Stop the display sleeping while the flow plays (installations, kiosks). Not in the desktop app. |

<!-- notes: main-output -->
### Custom UI
This node has a custom Vue component (`MainOutputNode.vue`) that provides:
- Large preview canvas
- Fullscreen toggle
- Resolution display
- Frame rate indicator

### Implementation

The MainOutput node uses a specialized rendering approach to bypass Vue reactivity issues:

1. **Direct Engine Access**: Gets texture from `ExecutionEngine.getNodeTexture()` instead of Vue reactive store
2. **Canvas 2D Display**: Uses `ThreeShaderRenderer.renderToCanvas()` to copy GPU texture to 2D canvas
3. **Animation Loop**: Runs `requestAnimationFrame` loop when runtime is active

```typescript
// Simplified flow:
const engine = getExecutionEngine()
const texture = engine.getNodeTexture(nodeId) as THREE.Texture
const threeRenderer = getThreeShaderRenderer()
threeRenderer.renderToCanvas(texture, canvas)
```

This approach is necessary because Vue's reactivity system loses `THREE.Texture` object identity when converting Map to plain object via `Object.fromEntries()`.

The custom UI component provides a larger preview than standard nodes, making it ideal as the final destination in visual processing pipelines.

### Usage
Connect any texture-producing node to the Main Output to see the final result:

```
[Shader] → [Blur] → [Color Correction] → [Main Output]
```

The Main Output node is typically the terminus of visual processing chains. Only one Main Output should generally be active in a flow, though multiple can exist for A/B comparison during development.
<!-- /notes -->

---
<!-- END GENERATED NODES -->

## Related Nodes

For other output-related functionality, see:

- **Audio Output** (`audio` category): Final audio output to speakers
- **Texture Display** (`visual` category): Inline texture preview
- **Monitor** (`debug` category): Value inspection
- **Console** (`debug` category): Text logging

---

## Output Philosophy

LATCH separates output destinations by media type:

| Media | Output Node | Category |
|-------|------------|----------|
| Visual/Texture | Main Output | outputs |
| Audio | Audio Output | audio |
| Data/Values | Monitor, Console | debug |
| External | HTTP, WebSocket, MIDI, etc. | connectivity |

This separation allows independent routing of different media streams and clear visualization of data flow in complex patches.
