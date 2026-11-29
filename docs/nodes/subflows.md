# Subflows Category

> Create reusable node groups with custom inputs and outputs in LATCH.

**Category Color:** Violet (`#7C3AED`)
**Icon:** `layers`

Subflows allow you to encapsulate groups of nodes into reusable components. Subflow Input and Output nodes define the interface of a subflow.

---

<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->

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
