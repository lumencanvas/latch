# Subflows Category

> Create reusable node groups with custom inputs and outputs in LATCH.

**Category Color:** Violet (`#7C3AED`)
**Icon:** `layers`

Subflows allow you to encapsulate groups of nodes into reusable components. Subflow Input and Output nodes define the interface of a subflow.

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

## Copy Index

Inside a subflow a Replicator runs: which copy this is (0, 1, 2 …) and how far along (0 to 1).

### Info

Put it inside a subflow that a Replicator runs: it tells each copy which one it is. Index counts from 0, Count is how many copies there are, and Fraction goes from 0 for the first to 1 for the last, handy for spreading copies out or shading them from one colour to another. Outside a Replicator it is copy 0 of 1.

**Tips:**
- Index × spacing → Pos X lines the copies up in a row.
- Fraction into a Color Ramp shades the copies across a gradient.
- Fraction × 360 → an angle arranges them in a circle.

**Works well with:** [Replicator](#replicator), `math`, [Color Ramp](./visual.md#color-ramp)

| Property | Value |
|----------|-------|
| **ID** | `copy-index` |
| **Icon** | `hash` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | copy index, index, replicator, clone, instance, which, number, subflow, pd clone $1 |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `index` | `number` | Index: 0 for the first copy, 1 for the next … |
| `count` | `number` | Count: How many copies there are |
| `fraction` | `number` | Fraction: 0 for the first copy to 1 for the last |

### Controls

None.

---

## Replicator

Runs a subflow many times at once: a row of lights, a field of shapes, a choir of voices.

### Info

Runs one of your subflows many times at once, each copy separately, with its own state: eight LFOs at different speeds, a row of lights, a field of shapes, a choir of voices. Inside the subflow, a Copy Index node says which copy it is (0, 1, 2 …) and Fraction (0 to 1 across the copies), so each one can be a little different. Wire a value into a port and every copy gets it; wire a list in and each copy takes its own item. Each output is a list of what every copy gave, ready for a Scene 3D, a Pack or anything that takes lists.

**Tips:**
- Make the subflow first (select nodes, Ctrl+G), add a Copy Index inside, then pick it here.
- Copy Index → Math → a position or a colour: the copies spread out on their own.
- Wire Objects outputs straight into Scene 3D: it takes the whole list.
- Double-click the node to edit the subflow; every copy follows.

**Works well with:** [Copy Index](#copy-index), [Subflow](#subflow), [Subflow Input](#subflow-input), [Subflow Output](#subflow-output), [Scene 3D](./3d.md#scene-3d)

| Property | Value |
|----------|-------|
| **ID** | `replicator` |
| **Icon** | `copy` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | replicator, clone, copies, instances, repeat, array, many, multiply, subflow, generative, pd clone, touchdesigner replicator |

### Inputs

None.

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `subflowId` | `select` | `""` |  | Subflow: The subflow every copy runs |
| `count` | `number` | `4` | 1 – 64, step 1 | Copies: How many copies run (up to 64) |
| `spread` | `toggle` | `true` |  | Split Lists: A list wired into a port gives each copy one item (round again if there are more copies); off, every copy gets the whole list |

---

## Subflow

Runs one of your subflows as a single node: its Subflow Inputs and Outputs become this node's ports.

### Info

A subflow is part of a flow packed into one reusable node. Select some nodes and press Ctrl+G (Cmd+G on a Mac) to make one: the wires that crossed the selection become its ports. Open it with Ctrl+E to change what is inside; every Subflow node using it follows. Drop more Subflow nodes and pick the same subflow to reuse it: each runs separately, with its own state (two LFOs inside run independently).

**Tips:**
- Add ports inside the subflow with Subflow Input and Subflow Output nodes; give them names and types.
- A Subflow Input left unwired gives its Default, or nothing, so the node it feeds keeps its own setting.
- Ctrl+Shift+G unpacks a Subflow node back into its nodes.
- Errors inside a subflow show on the Subflow node, with the name of the node that failed.

**Works well with:** [Subflow Input](#subflow-input), [Subflow Output](#subflow-output)

| Property | Value |
|----------|-------|
| **ID** | `subflow` |
| **Icon** | `layers` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |
| **Tags** | subflow, group, macro, reuse, module, abstraction, patcher, subpatch, bpatcher, encapsulate, component |

### Inputs

None.

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `subflowId` | `select` | `""` |  | Subflow: Which subflow this node runs. Each node runs its own copy, with its own state. |

---

## Subflow Input

Input port for a subflow

### Info

Defines an input port on a subflow. When a subflow is used as a node inside another flow, each Subflow Input becomes a visible input on that node. Set the port name and type so the parent flow knows what to connect.

**Tips:**
- The port name must be unique within the subflow or the inputs will collide.
- Setting a default value lets the subflow work even when the parent leaves the input disconnected.
- Change the port type from "any" to a specific type to enforce connection compatibility.

**Works well with:** [Subflow Output](#subflow-output), [Function](./code.md#function), [Expression](./code.md#expression), [Router](./data.md#router)

| Property | Value |
|----------|-------|
| **ID** | `subflow-input` |
| **Icon** | `log-in` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

None.

### Outputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `portName` | `text` | `input` |  | Port Name |
| `portType` | `select` | `any` | `any`, `number`, `string`, `boolean`, `trigger`, `audio`, `texture`, `data` | Type |
| `defaultValue` | `text` | `""` |  | Default |

<!-- notes: subflow-input -->
### Implementation
Exposes an input port on the parent subflow node. When the subflow is used as a node, connections to this port appear at the position defined by this Subflow Input node.
<!-- /notes -->

---

## Subflow Output

Output port for a subflow

### Info

Defines an output port on a subflow. When a subflow is used as a node inside another flow, each Subflow Output becomes a visible output on that node. Pair it with one or more Subflow Inputs to build reusable processing blocks.

**Tips:**
- Give each output a descriptive port name so the parent flow is easy to read.
- You can have multiple outputs to return different signals from the same subflow.

**Works well with:** [Subflow Input](#subflow-input), [Function](./code.md#function), [Expression](./code.md#expression), [Router](./data.md#router)

| Property | Value |
|----------|-------|
| **ID** | `subflow-output` |
| **Icon** | `log-out` |
| **Version** | 1.0.0 |
| **Platforms** | web, electron |

### Inputs

| Port | Type | Description |
|------|------|-------------|
| `value` | `any` | Value |

### Outputs

None.

### Controls

| Control | Type | Default | Range / options | Description |
|---------|------|---------|-----------------|-------------|
| `portName` | `text` | `output` |  | Port Name |
| `portType` | `select` | `any` | `any`, `number`, `string`, `boolean`, `trigger`, `audio`, `texture`, `data` | Type |

<!-- notes: subflow-output -->
### Implementation
Exposes an output port on the parent subflow node. Values connected to this node's input become available as outputs when the subflow is used.
<!-- /notes -->

---
<!-- END GENERATED NODES -->

## Creating Subflows

1. **Select nodes** you want to group
2. **Create subflow** from selection (right-click menu or shortcut)
3. **Add Subflow Input nodes** for each input the group needs
4. **Add Subflow Output nodes** for each output the group provides
5. **Name the ports** descriptively using the `portName` control
6. **Set types** to enable type checking on the subflow interface

### Example: Stereo Gain Subflow

Inside the subflow:
```
[Subflow Input: "left", audio]  → [Gain] → [Subflow Output: "leftOut", audio]
[Subflow Input: "right", audio] → [Gain] → [Subflow Output: "rightOut", audio]
[Subflow Input: "gain", number] → [Gain.gain]
                                → [Gain.gain]
```

When used as a node:
```
         ┌─────────────┐
left  ──▶│             │──▶ leftOut
right ──▶│ Stereo Gain │──▶ rightOut
gain  ──▶│             │
         └─────────────┘
```

---

## Best Practices

- **Descriptive port names**: Use clear names that describe the data's purpose
- **Type constraints**: Set appropriate types to catch connection errors early
- **Default values**: Provide sensible defaults for optional inputs
- **Documentation**: Add comments inside the subflow explaining its purpose
- **Consistent ordering**: Place inputs on the left, outputs on the right
