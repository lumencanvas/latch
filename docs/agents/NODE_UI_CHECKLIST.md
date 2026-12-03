# Node UI checklist (U1, 2026-12-02)

For a new node, or one being changed. The patterns are in `docs/architecture/NODE_SPEC.md` ("Custom
UI"); `BaseNode.vue` lays out nodes without a `ui`.

1. **Collapsed** is the header only, ports stacked on it (fixed in BaseNode for every node: the
   port-count min-height applied when collapsed too, leaving an empty box).
2. **Expanded**, the face shows what's used while playing; setup lives in Properties
   (`surfaces: ['panel']` rows, or past the auto layout's eight inline controls). Nothing the node
   plays should hide behind "N more in properties" (Timeline's second track did).
3. **Run buttons** for a node that does something on a trigger (Generate, Speak, Play/Stop): first
   row, through `press()`/`ctx.trig` so the button and the input are one path.
4. **Modes** hide what they don't use (`when`), including a mode's own numbers (Speech to Text showed
   Chunk Interval in every mode).
5. **Labels** fit: short labels and short select options (put the detail in `description`, which the
   panel shows); no wrapping or "…" on the face.
6. **One preview**: BaseNode already previews a texture output; don't add an `image` widget for it.
7. **Pickers** say which samples fit (`props.samples` on the control; the face and the panel both read
   it).
8. **Status** as a readout when the node loads or fails (Status, Error), not only the badge.
9. **Properties** keeps every control, with its expose button.
10. Check it in the browser at 100 % next to a node it resembles (LLM and LLM → JSON, Record Video).

Nodes gone over in U1: LLM, LLM → JSON, Text to Image, Speech to Text, Text to Speech, the Characters
nodes (Avatar, Alive, Lip Sync, Look At, Reach, Face → Avatar, Motion, Body → Avatar), Timeline, Duck,
LUT FX, 3D Model. Changed: LLM, LLM → JSON, Text to Image, Speech to Text, Text to Speech, Motion,
Avatar (label), Timeline; the others already fit.
