# Port types and controls

What travels along a wire, what can be wired to what, and the controls a node can have. For how to declare
them, see the [node specification](../architecture/NODE_SPEC.md).

## Port types

A port's colour is its type, and so is how its wire is drawn, for anyone who can't go by the colour. A wire
joins two ports of the same type. The last column says which other types a port can be wired into.

Every port can be wired into an `any` port, and an `any` port into every other.

| Type | Colour | What it carries | Also goes into |
|---|---|---|---|
| `trigger` | amber | That something happened, for one frame | |
| `number` | teal | A number | `string`, `boolean`, `data` |
| `string` | purple | Text | `data` |
| `boolean` | red, dotted | True or false | `number`, `string`, `data` |
| `data` | grey | Anything JSON can hold | `string` |
| `array` | sky blue | A list | `data` |
| `any` | light grey, dotted | Anything | |
| `audio` | green | Sound | |
| `video` | blue | A playing video or camera | |
| `texture` | pink, dashed | A picture on the graphics card | |
| `buffer` | lime, dashed | Many items of a few numbers each, such as where every particle is | |
| `scene3d` | sky blue | A 3D scene | |
| `object3d` | light blue | Something in a 3D scene | |
| `geometry3d` | pale blue | A shape | |
| `material3d` | paler blue | What a shape's surface looks like | |
| `camera3d` | dark blue | Where a scene is seen from | |
| `light3d` | yellow | A light | `object3d` |
| `transform3d` | pale cyan | A position, a rotation and a scale | `data` |
| `physics` | rose, dashed | A physics world, for the bodies in it | |
| `device` | orange, dashed | A connected board, for the nodes that use its pins | |

On the way, LATCH turns:

- a boolean into a number: 1 or 0
- a number into a boolean: false for 0, true for anything else
- a number or a boolean into text

Everything else arrives as it left. Text isn't read as a number: use
[To Number](./data.md#to-number) for that. Data wired into a `string` port should be text already;
[JSON Stringify](./data.md#json-stringify) makes text of the rest.

## Controls

A control is a setting on the node. If it has the same id as an input, the control is the value until
something is wired in.

| Type | What it is | `props` |
|---|---|---|
| `number` | A number to type or drag | `min`, `max`, `step`, `placeholder` |
| `slider` | A number on a slider | `min` (0), `max` (1), `step` (0.01) |
| `toggle` | On or off | |
| `select` | One of a list | `options`: `['sine', 'square']`, or `[{ value: 'sine', label: 'Sine' }]` |
| `text` | Text | `placeholder`; `multiline`, `rows` and `wrap` for more than a line |
| `code` | Code, in the code editor | `rows` |
| `color` | A colour | |
| `gradient` | Colours along a line | |
| `curve` | A curve, drawn | |
| `asset-picker` | A file from the asset library | `assetType`: `image`, `video`, `audio`, … or `all` |
| `connection` | One of the Connection Manager's connections | `protocol`, such as `mqtt` |

A few more belong to one built-in node each.

`when` shows a control, or a port, only in some modes: `when: { mode: 'advanced' }`, or
`when: { mode: { in: ['lfo', 'envelope'] } }`. Every condition has to match. A port with a wire on it always
shows.

## A node with a face of its own

Most nodes need no component: a `ui` schema lays out their controls (see
[Contributing](./contributing.md#custom-ui-ui-schema-vs-component)). A component is for a node that
captures raw input, shows a live surface, or has a shape of its own. This makes one:

```bash
npm run new-node -- <category> <id> --component
```

It sits beside its `node.ts`:

```
registry/inputs/trigger/
├── node.ts          # The definition, with component: markRaw(TriggerNode)
├── TriggerNode.vue  # Its face on the canvas
└── PanelTile.vue    # Its tile on the Control Panel, if it has one
```

## Its ports

`NodePorts` draws every port the definition declares, with its name, its type, its live value and
what a screen reader needs. The component's root must be `position: relative`.

```vue
<script setup lang="ts">
import type { NodeProps } from '@vue-flow/core'
import NodePorts from '@/components/nodes/NodePorts.vue'
import { useFlowHistory } from '@/composables/useFlowHistory'
import { useFlowsStore } from '@/stores/flows'

const props = defineProps<NodeProps>()
const flows = useFlowsStore()
const { recordParamEdit } = useFlowHistory()

// Through recordParamEdit, so it can be undone.
function setValue(value: number) {
  recordParamEdit(props.id, 'Change My Node', () => flows.updateNodeData(props.id, { value }))
}
</script>

<template>
  <div class="my-node">
    <NodePorts
      :node-id="props.id"
      node-type="my-node"
      :selected="props.selected"
    />
    <button @click="setValue(1)">
      Set
    </button>
  </div>
</template>

<style scoped>
.my-node {
  position: relative;
}
</style>
```

Give it `inputs` and `outputs` instead of `node-type` when the ports depend on something, as the
Emulator's depend on how many players its core supports. A face that puts a port somewhere else, as
Output does, draws that one with `PortHandle`, which sits on the edge of the element around it.

## Its name

A person can name each node, so a header shows that and not the type's name. `NodeTitle` does, cuts a
long one short, and lets it be changed with a double-click:

```vue
<header class="node-header">
  <NodeTitle
    :node-id="props.id"
    :label="nodeTitle(props.data, 'my-node')"
  />
</header>
```

`NodeTitle` is in `@/components/nodes/NodeTitle.vue` and `nodeTitle` in `@/components/nodes/nodeFace`.
The name is in the header's own `color`.

## Ports that come and go

A node's own data can add to what its definition declares. A Shader has a port and a control for each of
its uniforms, a Dispatch an output for each of its conditions, and a Subflow the ports of the flow inside
it:

| In the node's data | Adds |
|---|---|
| `_dynamicInputs`, `_dynamicOutputs` | Ports: `{ id, type, label }` |
| `_dynamicControls` | Controls: `{ id, type, label, default, props }` |

One with an id the definition already has is left out. The canvas, wiring and both engines read them there,
so an exported flow keeps them. An executor sets them by returning an output of that name.
