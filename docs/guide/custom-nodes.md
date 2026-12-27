# Your own nodes

The desktop app takes nodes you write yourself. Each one is a folder with two files: what the node is,
and what it does. They load when LATCH starts, and again each time you save.

They need no build step and no copy of LATCH's code. To add a node to LATCH itself, see
[Write a node](../nodes/contributing.md).

## Where they go

In a folder called `custom-nodes`, which LATCH makes the first time it starts:

| System | Folder |
|---|---|
| macOS | `~/Library/Application Support/latch/custom-nodes` |
| Windows | `%APPDATA%\latch\custom-nodes` |
| Linux | `~/.config/latch/custom-nodes` |

The browser app has no such folder, so it can't use them yet.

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
  "platforms": ["electron"],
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

Save both and **My Smooth** is in the node library, under Math. `"performance": {}` gives it a tile on the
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

## Be careful with other people's

A custom node's code can do anything LATCH can. Only use one you wrote, or have read.

## All a definition can say

Ports that only show in one mode, a layout of your own, help text, a Control Panel tile with its own
arrangement: a `definition.json` can say everything a built-in node's definition can, except code. The
[node specification](../architecture/NODE_SPEC.md) lists it, and [Port types](../nodes/node-types.md) has
the types a port can be.
