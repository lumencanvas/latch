# Characters Category

> Characters nodes in LATCH.

**Category Color:** `#F43F5E`
**Icon:** `({ size, strokeWidth = 2, absoluteStrokeWidth, color, class: classes, ...props }, { attrs, slots }) => {
  return vue.h(
    "svg",
    {
      ...defaultAttributes,
      width: size || defaultAttributes.width,
      height: size || defaultAttributes.height,
      stroke: color || defaultAttributes.stroke,
      "stroke-width": absoluteStrokeWidth ? Number(strokeWidth) * 24 / Number(size) : strokeWidth,
      ...attrs,
      class: ["lucide", `lucide-${toKebabCase(iconName)}`],
      ...props
    },
    [...iconNode.map((child) => vue.h(...child)), ...slots.default ? [slots.default()] : []]
  );
}`

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Avatar

A character from a VRM, GLB or FBX file, ready to pose and animate, with its expressions

### Info

Loads a character from a file in your library or a URL: VRM (VRoid and most VTuber avatars), GLB or glTF (Mixamo, Ready Player Me, Blender exports) or FBX. Every character is brought to the same standing pose and size, facing the camera with its feet on the floor, so the other Characters nodes work on any of them. Wire Object into Scene 3D. Expression sets a face (happy, sad, surprised, a mouth shape…) with Amount; Hide parts takes off glasses, a hat or anything the Parts output lists. A VRM file says who made it and whether it may be shared: the node shows it.

**Tips:**
- To try it, set the URL to /samples/avatar-demo.vrm: Boxy, a small character made for LATCH (public domain), with a Hat part and happy, aa and blink expressions.
- VRoid Hub and VRoid Studio give free VRM characters; check each one's licence before using it in public.
- A camera at height 1.4 looking at 1.3 frames a face; at 1 looking at 0.9, the whole body.
- Wire Clips into a Clip Player to play the animations that came in the file.
- An LFO into Amount with Expression on Blink makes it blink; Alive (coming with this category) will do it for you.

**Works well with:** [Scene 3D](./3d.md#scene-3d), [Camera 3D](./3d.md#camera-3d), [Clip Player](./3d.md#clip-player), [Transform 3D](./3d.md#transform-3d), [Directional Light](./3d.md#directional-light)

| Property | Value |
|----------|-------|
| **ID** | `avatar` |
| **Icon** | `person-standing` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | avatar, character, vrm, vroid, mixamo, humanoid, person, model, glb, fbx, expression, face, puppet, vtuber, 3d |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `url` | `string` | URL: Overrides the file and the URL control |
| `expression` | `string` | Expression: An expression name (happy, sad, aa, blink…); overrides the control |
| `amount` | `number` | Amount: How strong the expression is, 0–1 |

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `object` | `object3d` | Object: The character: on to Scene 3D, a Clip Player or a Transform 3D |
| `ready` | `boolean` | Ready |
| `status` | `string` | Status: The format and rig, Loading…, or what went wrong |
| `licence` | `string` | Licence: What a VRM file says about using and sharing it |
| `warnings` | `string` | Warnings |
| `clips` | `array` | Clips: The animations in the file (for a Clip Player) |
| `parts` | `array` | Parts: Its wardrobe parts (hair, top, shoes…), by name |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `file` | `asset-picker` | — |  | Model file: A .vrm, .glb or .fbx from your library |
| `url` | `text` | `""` |  | or URL: A model on the web (used instead of the file) |
| `expression` | `select` | `neutral` | `neutral`, `happy`, `angry`, `sad`, `relaxed`, `surprised`, `blink`, `aa`, … (12) | Expression |
| `amount` | `slider` | `1` | 0 – 1, step 0.01 | Amount |
| `hide` | `text` | `""` |  | Hide parts: Part names to hide, separated by commas (the Parts output lists them) |

---
<!-- END GENERATED NODES -->
