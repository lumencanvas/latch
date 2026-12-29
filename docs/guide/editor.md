# The editor

## Nodes and wires

- **Add a node**: drag it from the sidebar, or tap it there.
- **Wire two nodes**: drag from an output (right side) to an input (left side). Let go over an empty
  part of the canvas to choose a new node to wire it to.
- **Inputs and controls**: many inputs have a control of the same name. The control is the value until
  something is wired in; then the wire is.
- **Port colours** are types: numbers, text, sound, pictures, 3D objects. LATCH turns one into another
  where that makes sense, and won't join two that can't. [Port types](../nodes/node-types.md) has the
  whole list.

## Playing

**Play**, **Pause** and **Stop** are in the header. The bar at the bottom shows frames per second,
errors, and which engine is running.

A flow pauses when its window is hidden. For one whose output isn't on the screen (lights, MIDI, a
relay), click **Pauses when hidden** in the bottom bar to keep it going. The choice is saved with the
flow.

In the desktop app, **Play natively** (beside Stop) plays the flow in a window of its own, in LATCH's
engine with no browser under it.

## Properties

Click a node to see its controls in the panel on the right. The crosshair button beside a control puts
it on the [Control Panel](control-panel.md).

**Runs in** at the bottom chooses which engine runs that kind of node, Rust or TypeScript. Both give
the same outputs, and you can leave it alone. [How it runs](how-it-runs.md) says why there are two.

## When a node can't run

It gets a badge that says why: a camera that isn't allowed, a printer that isn't paired, a browser that
can't do it. The rest of the flow keeps playing.

## AI models

The nodes under **AI (Local)** run on your own machine. Each needs a model, which LATCH downloads once and keeps. The brain
button in the header lists them with their sizes, and says which fit your computer.

![The local AI models](../images/ai-models.webp)

## Connections

Brokers, relays, web APIs and AI servers are set up once in the **Connection Manager** (the plug icon),
and nodes choose one by name. A flow keeps its connections, and a node connects the one it uses when you
press Play. **Connect when LATCH starts** does it sooner.

A web API's key goes in the connection's **Headers**. It's sent only to that API's own address. For a
request you make often, add a **template** on the HTTP Request node: its address, headers and body, with
`{{name}}` where a value comes in. **Run Test** tries it.

A saved password or key is never shown again; type over it to change it. The desktop app encrypts them
with your system's own key. A browser has no such key, so there they're stored in its profile as they are.
See [Passwords and keys](sharing.md#passwords-and-keys) for what goes along when you share a flow.

![The Connection Manager's kinds of connection](../images/connections.webp)

## Subflows

Select some nodes and press ⌘G (Ctrl+G) to make them one. Double-click it to go inside, Escape to come
out. A subflow can be used many times, and changing it changes every copy.
[Subflows](../nodes/subflows.md) has more.

## Your flows

**Flows** in the header lists them all. Closing a tab doesn't delete a flow: it stays in the list.
**Import** and **Paste** bring in a flow someone sent. LATCH says so first when one has code in it, or
can reach your devices or the network.

LATCH saves as you work. To keep a copy somewhere safe, use **Export all** in the same list.

## Shortcuts

On Windows and Linux, ⌘ is Ctrl. The **?** button in the header has this list too.

| Keys | |
|---|---|
| ⌘S | Save every flow now (they save by themselves too) |
| ⌘Z, ⌘⇧Z | Undo, redo |
| ⌘C, ⌘X, ⌘V, ⌘D | Copy, cut, paste, duplicate |
| ⌘A | Select all |
| Shift and drag | Select the nodes in a box |
| ⌘ and click | Add a node to the selection |
| Del | Delete what's selected |
| ⇧⌥L | Tidy the graph (what's selected, or all of it) |
| ⌘G, ⌘⇧G | Make a subflow, unpack it |
| ⌘E | Edit the selected subflow |
| Arrows | Move between nodes, or move the selected one |
| Enter | Select the focused node |
| W | Start a wire from the focused node |
| Esc | Clear the selection, or cancel a wire |
