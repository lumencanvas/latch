# Full sweep: codebase, architecture, security, runtime (2026-12-03)

Maintainer: "audit that work and the entirety of latch and the overall architecture and codebase and
also check for monolithic files … fix anything that should be fixed". On `post-1.10.0` (main = 1.10.0
plus the local 1.10.1 candidate). Method: whole-repo measurements and an import graph from the app's
entries (editor, player, Electron main) run here; three reviewers given the code, not conclusions: a
cold review of the day's fixes, a deep read of the core runtime and persistence, and a security review
of the platform boundary; a fourth cold review of this sweep's own fixes (results at the end).

## 1. The codebase in numbers

| | |
|---|---|
| Source (non-test `.ts`/`.vue`) | ~156,000 lines after this sweep (−4,500 dead) |
| Tests | 451 files, ~53,000 lines, 4,650+ tests |
| Nodes | 394 in 22 categories; 336 named by at least one test (58 not: the OpenCV family, bellows effects, CLASP nodes, several image FX; some covered by shared tests under other names) |
| Largest areas | registry 59k lines (502 files), services 37k, components 34k, engine 8.6k, stores 5.7k |
| Import cycles | 9, all type-only or function references (no load-order risk); the registry's eager glob has its own guard test |
| Lint | 0 errors; 46 warnings, all in tests (unused variables, `any`) |
| Type escapes (non-test) | 42 `any`, 61 `as unknown as`, 38 `eslint-disable`; 1 TODO |
| Leak patterns across 474 node files | none real (9 flagged by a scan; all constants, `once` listeners, or state with a dispose) |
| Shipped-package advisories | 1 moderate: DOMPurify < 3.4.18 inside Monaco, `SAFE_FOR_TEMPLATES` bypass. **Not reachable**: Monaco vendors its own copy and never sets that option; an npm override would only silence the audit (tried and reverted) |

## 2. Findings and what was done

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | **An imported flow could switch its own disabled code back on.** A Function node arriving with code disabled plus a dynamic control named `_codeDisabled` (or `code`, or `nodeType`) exposed on the Control Panel: one touch wrote `false`, the gate only blocked exactly `true`, the code ran with the library in reach (share link, file, paste, agent import). | **high (security)** | **fixed** (6aa5805): such dynamic controls are never shown, exposed, mapped or offered to agents; control writes can't clear the flag or change a node's type; the gate fails closed |
| 2 | Credentials typed into text (a login in a URL, `api_key=`, webhooks, `Authorization`) were taken out only of player links; Copy/Export "without secrets" and agent reads kept them, and such a flow exported with no prompt. | medium (security) | **fixed** (4b134e3) |
| 3 | EmulatorJS's loader ran from the moving `stable` path on its CDN, in the app's window; a flow could pick any path there. | medium (supply chain) | **fixed** (165f549): pinned to 4.2.3 (loader, path check, desktop CSP) |
| 4 | An HTTP connection's headers went along when a node's URL pointed elsewhere. | low | **fixed** (7cd46c1) |
| 5 | latch.design sent no `X-Content-Type-Options`. | low | **fixed** (33d647f); framing protection and a web CSP are the maintainer's (they decide whether the player can be embedded) |
| 6 | **A frame still running at Stop kept going** (a synth after a MediaPipe node kept sounding); **one async node that never settled froze the engine for good**, Stop/Play included; deleted nodes ran mid-frame; a deferred result from before Stop→Play was accepted. | **high (runtime)** | **fixed** (e890003): run generation |
| 7 | A `migrate()` that threw stopped the library loading and silently left autosave off. | high (data) | **fixed** (1480f2c) |
| 8 | Autosave fired only on the open flow; other flows' changes (subflow write-backs, pruned wires, Control Panel splits) were lost on close. | medium (data) | **fixed** (1480f2c) |
| 9 | Import took validation errors as warnings: two nodes with one id, or a newer-format file with no validation at all. | medium (data) | **fixed** (0a385e5) |
| 10 | MQTT Disconnect was undone 5 s later (its own close taken for a drop); editing a connected MQTT connection failed the same way. Older than today's fixes; today's audit had wrongly called this path fine. | medium | **fixed** (47217ef) |
| 11 | Today's "Connection lost" fix let running nodes dial every 2 s into a reconnecting link, showing an error for the whole outage. | medium | **fixed** (47217ef) |
| 12 | Refused MQTT publishes went to error listeners nobody registers. | low | **fixed** (47217ef): the MQTT node's Error output |
| 13 | Body → Avatar's lean fix didn't apply at a desk (hips out of view: head still bowed 40°) and swung up to 72° for a body lying on its side. | medium | **fixed** (bd8cbcd) |
| 14 | 20 source files unreachable from any entry: 8 archived node components (3,767 lines), the Pixi bridge (711 lines) and `pixi.js`, two empty barrels. | tidy | **removed** (0f56329, 89c9fc7); kept on purpose: `dev/fxCheck`, the docs generators, `CredentialStore` (a documented follow-on), the dormant WebGPU/TSL seam |
| 15 | The public-exports test timed out under a busy machine (its first barrel import > 30 s). | tests | **fixed** (b659210) |
| 16 | **Re-importing a flow moves its Control Panel from the original to the copy** (node ids are kept on import; panel ownership is "last flow holding the node id"). | high (data) | **open, next release**: give imported nodes fresh ids when any collide, remapping wires, panel entries and tiles, scenes, bindings, motions and subflow parameters (six id-keyed structures; too wide to rush into a bug-fix release) |
| 17 | Undo restores whole snapshots, so it also reverts changes it never recorded (scene recall, engine write-backs) and can't bring back wires a subflow port removal pruned in another flow. | medium | open: route every flow change through one recorded write path |
| 18 | Races: fast flow switching can save one flow's connections into another; a cross-tab "saved" during this tab's own save; an autosave landing just after a delete. | low–medium (plausible) | open |
| 19 | Dirty execution mode is built and tested but nothing switches it on; it has a dormant bug (a wire added or removed between unchanged pure nodes doesn't re-run the target). `spec.deferred` is ignored for built-in nodes. | design | open: decide to finish or drop |
| 20 | Performance: a deep watch re-expands and re-sorts the graph on every drag tick while playing; every node writes the reactive metrics map every frame. | perf | open |
| 21 | Editor import of a code-free flow shows no reach summary (camera, network) and runs at once if playing; on desktop camera/mic need no Chromium prompt. | medium (security) | **the maintainer's call** (a new prompt is beyond the security plan) |
| 22 | Runtime CDN code without hashes: MediaPipe WASM, the onnxruntime-web dev build and transformers 3.5.1 `dist/` (Kokoro's runtime), all version-pinned. | low (supply chain) | the maintainer's call (with MediaPipe self-hosting) |
| 23 | The Function node's preamble doesn't stop `(function(){return this})()` reaching the real global (sloppy mode, `with`). | note | accepted design ("restricted, not a sandbox"; trust is the import prompt) |

## 3. Architecture

**Sound.** The node registry (definition + executor per folder, eager glob with a cycle guard),
`defineNodeState`/`defineLifecycle` cleanup, `expandGraph` (pure, budgeted), `fileFormat` (no store or
I/O), the closed-over capability context, per-flow resource tokens, the Electron boundary (sandbox,
context isolation, sender-checked IPC, fuses), and the import trust paths all hold up.

**Monoliths** (script lines are what matter for Vue files; their CSS inflates the totals):

| File | Lines | Natural seams |
|---|---|---|
| `stores/flows.ts` | 1,977 | file-format conversion (beside `fileFormat`); subflow operations as pure functions; import/export/download (DOM work) into a composable; node and edge editing as the core |
| `views/ControlPanelView.vue` | 2,111 (812 script) | tile layout (drag, resize, keys), perform mode, scope drawing, output tiles |
| `views/EditorView.vue` | 1,810 (1,133 script) | wire suggestions, snippet placement, clipboard (copy/cut/paste/duplicate/delete), subflow actions, shortcuts |
| `engine/executors/clasp.ts` | 1,752 | connection pool; video send/receive (~600 lines); the rest per node (it is the one documented exception to co-location) |
| `engine/ExecutionEngine.ts` | 1,296 | context/coercion; graph index + topo sort; node execution; dirty/deferred; frame driver |
| `stores/ui.ts` | 1,093 | the Control Panel (≈ lines 570–1000) is saved flow data held in a UI store, keyed only by node id: the root of finding 16 |
| `components/modals/AIModelManagerModal.vue`, `PropertiesPanel.vue`, `BaseNode.vue`, `AppSidebar.vue` | 1,100–1,700 | template/style heavy; split by panel section when next touched |

**Layering.** The engine imports the runtime, flows, nodes and connections stores and writes into the
flows store; the executors barrel imports the registry, which imports the engine back (type-level
mostly). **Duplication:** two node-migration paths (stored vs file) with different edge behaviour; the
non-control data keys listed in four places; Vue Flow type resolution in three; download code twice.
**Unused store/engine APIs** (called only from tests): `importFlow`, `migrateDocument`, `markSaved`,
`updateNodeDynamicInputs/Controls`, `setNodes/setEdges`, `recordNodeError`, `incrementFrameCount`,
`getAllNodeOutputs`, `setDeferredNodeTypes`.

**Plan for the monoliths.** Not in 1.10.1 (a bug-fix release, and neither view has its own tests):
after it, one file per change, each behind tests written first for the part being moved: `flows.ts`
(finding 16's id work lands there anyway), then `ExecutionEngine.ts`, `EditorView.vue`,
`ControlPanelView.vue` (with the Control Panel moving out of `ui.ts`), then `executors/clasp.ts`.

## 4. Cold review of this sweep's fixes

A fourth reviewer read the nine fix commits cold. Its findings, all fixed in one commit (see
`git log`): a failed migration was still saved at the current version (`versionToSave`); hiding every
`_` id hid subflow parameters with nanoid ids starting with `_`; a node saved with the flag `false`
couldn't be enabled; the text scrubber blanked templates, prose after "bearer" and GLSL, and agents
writing back a URL they had read lost the key (now a mask they can't write back); dirty mode ran
end-of-frame hooks for a stopped run; import asked for trust before refusing a broken file, and agents
didn't get the reason; the Emulator's saved `stable` path now migrates. Kept as a documented
trade-off: with the hips out of view, Body → Avatar's Lean off also straightens a neck bent toward the
desk. Found sound: the MQTT/dialling fix, the HTTP header fix, autosave and import refusal otherwise.
Gates after: 452 files, 4,653 tests.
