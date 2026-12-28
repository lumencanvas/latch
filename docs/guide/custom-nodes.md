# Your own nodes

LATCH takes nodes you write yourself. Each one is a folder with two files: what the node is, and what it
does. They need no build step and no copy of LATCH's code. To add a node to LATCH itself, see
[Write a node](../nodes/contributing.md).

**Custom nodes…**, under the list of nodes in the sidebar, shows the ones you have, and is where they
come in.

## In the desktop app

They go in a folder called `custom-nodes`. **Custom nodes…** opens it. LATCH loads what's there when it
starts, and a node again each time you save it.

| System | Folder |
|---|---|
| macOS | `~/Library/Application Support/latch/custom-nodes` |
| Windows | `%APPDATA%\latch\custom-nodes` |
| Linux | `~/.config/latch/custom-nodes` |

## In the browser

Drop the node's folder on **Custom nodes…**, or choose it there. A `.zip` of the folder works too, and so
do the two files by themselves. LATCH shows you the code and what the node says it will use, and adds it
once you say so.

It's kept in that browser. After you change its files, add it again: it takes the place of the old one, and
the nodes you have placed go on with the new code.

### While you're writing one

In Chrome and Edge, **Link a folder** saves you adding it again. LATCH shows you the node once, as above, and
from then on reads its folder again whenever you save. You can link one node's folder, or a folder of them.

- Whatever is saved in a linked folder runs without LATCH asking again. Only link one that nobody else can
  change.
- After you reload the page, the browser may want to be asked before LATCH can read the folder again. LATCH
  tells you so, with a button. Until you press it, the node works as it last did, and what you save isn't seen.
  Some browsers offer to allow it on every visit.
- To unlink one, delete it, or add it again with **Choose a folder**.

## A first node

This one follows a number slowly, so a jump becomes a glide. Make a folder `my-smooth` in
`custom-nodes`, with these two files.

`definition.json`

```json
{
  "id": "my-smooth",
  "name": "My Smooth",
  "version": "1.0.0",
  "description": "Follows a number slowly",
  "icon": "activity",
  "category": "math",
  "platforms": ["web", "electron"],
  "inputs": [{ "id": "value", "type": "number", "label": "Value" }],
  "outputs": [{ "id": "result", "type": "number", "label": "Result" }],
  "controls": [
    {
      "id": "speed",
      "type": "slider",
      "label": "Speed",
      "default": 4,
      "props": { "min": 0.1, "max": 20, "step": 0.1 }
    }
  ],
  "performance": {}
}
```

`executor.js`

```js
let now = 0

export default function (ctx) {
  const target = ctx.num('value')
  now += (target - now) * Math.min(1, ctx.num('speed') * ctx.deltaTime)
  return { result: now }
}
```

Save both (and in the browser, add or link the folder), and **My Smooth** is in the node library, under Math. `"performance": {}` gives it a tile on the
Control Panel; leave it out if you don't want one.

## What the code gets

LATCH calls your function every frame while the flow plays. It returns its outputs by port id. If it
returns nothing, it has no outputs that frame.

| | |
|---|---|
| `ctx.num('speed')` | A number: what's wired into that input, or else the control of that name. `ctx.num('speed', 4)` says what to use if there's neither |
| `ctx.bool('on')`, `ctx.str('name')` | The same, for a boolean and for text |
| `ctx.trig('go')` | True for the one frame a trigger arrives |
| `ctx.inputs.get('value')` | What's wired in, as it is: use it for lists, data and textures |
| `ctx.controls.get('speed')` | What the control is set to, whatever is wired in |
| `ctx.deltaTime`, `ctx.totalTime` | Seconds since the last frame, and since Play |
| `ctx.frameCount` | The frame's number |
| `ctx.nodeId` | This node's id |

A variable outside the function, like `now` above, belongs to one node. Two My Smooth nodes each have
their own, and it starts again at every Play.

The function may be `async`. The flow waits for it, so don't wait for anything slow on every frame.

## When something's wrong

If a file has a mistake in it, LATCH says which node and why, and keeps the last version that worked. If
the code fails while it runs, the node shows the error, as any other node does.

## TypeScript

Call the file `executor.ts` instead. The types are removed, not checked, so your editor is what finds type
mistakes. Things that need compiling, such as `enum`, don't work.

## Rust, and other languages

Put an `executor.wasm` there instead of the `.js` file. For Rust, the `latch-node-sdk` crate does the
wiring: your node is a struct, and its fields are its state. There's a working one, and a TypeScript one
beside it, in
[`native/examples/custom-nodes`](../../native/examples/custom-nodes/README.md).
A node has one executor: `.js`, `.ts` or `.wasm`.

## Where they run

In the editor, in **Play natively**, in [kiosk mode](../KIOSK.md) and in an [exported app](../EXPORT_APP.md),
which carries its own copy. From a terminal, tell `latch` where they are:

```sh
latch run flow.latch --nodes path/to/custom-nodes
```

Outside the editor there's no web page around your code, so `fetch`, `setTimeout` and `document` aren't
there. The wired-in inputs are the way in for anything from outside: an HTTP Request node, for instance.
`OffscreenCanvas` is there to draw on. A three.js object that comes in on a wire has its usual methods
(`position.set`, `lookAt`, `add`, `clone`), but its geometry can't be changed point by point.

A node may use a second of the processor's time in one frame, and is stopped if it takes more.

A flow with a custom node doesn't carry the node. Give people its folder too. Until they add it, the
node shows as **Unknown**, with its wires and settings kept.

## Be careful with other people's

A custom node's code can do anything LATCH can: read your flows, use your devices, send things over the
network. Only use one you wrote, or have read. One in WebAssembly (`executor.wasm`) can't do any of that.

## All a definition can say

Ports that only show in one mode, a layout of your own, help text, a Control Panel tile with its own
arrangement: a `definition.json` can say everything a built-in node's definition can, except code. The
[node specification](../architecture/NODE_SPEC.md) lists it, and [Port types](../nodes/node-types.md) has
the types a port can be.
