# Refactor plan: breaking up the large files with parity (2026-12)

Maintainer (2026-12-03): "for larger files plan to break those up using smart separation of concerns
and reusability while maintaining parity". Evidence: `AUDIT_2026-12-03_full-sweep.md` §3 (sizes, seams,
duplication, layering). This plan says what moves where, what becomes shared, and how each step proves
nothing changed.

## 1. Rules for every step

1. **Parity first.** A refactor commit changes no behaviour: same store and module APIs (actions stay on
   the store and delegate), same generated docs (`npm run docs:nodes`, `docs:llm` produce no diff), same
   public exports (`tests/contracts/public-exports.ts` green), same saved data (round-trip tests).
   Bug fixes found on the way go in their own commit before or after, never inside the move.
2. **Characterization tests before moving.** For the part being moved, write tests of what it does now
   (including edge cases the move could break), run them green on the old code, then move. The views
   (`EditorView`, `ControlPanelView`) have no tests of their own today: their composables get tests as
   they are extracted, written against the old behaviour.
3. **One file per change**, on its own branch from the current release branch (`refactor-<file>`),
   gates green, then one cold review of the change (give the reviewer the diff, not conclusions).
4. **Extract what's used twice**; don't build abstractions for one caller. Name modules after what they
   do (`flowDoc`, `subflowOps`), not layers (`utils2`, `helpers`).
5. **Size is a symptom, not the target.** Aim for modules a person can read in one sitting (roughly
   ≤ 500 lines of script); a cohesive 700-line module is fine.
6. **UI parity check in Chrome** (Claude in Chrome tab, production build via `vite preview` on a port
   other than 5173, scratch flows deleted after): the checklist in §4 for the file touched.
7. Gates: `npm run typecheck`, `npm run lint:check`, `npx vitest run` (full), `npx vite build`.

## 2. Shared pieces to extract first (small, each removes duplication)

| New module | From | Why |
|---|---|---|
| `services/nodeData.ts`: `RESERVED_DATA_KEYS`, `isControlKey`, `splitControls`, and **one** node-migration routine used by both load paths | `stores/flows.ts` (`migrateStoredNode`, `RESERVED_DATA_KEYS`), `services/fileFormat.ts` (`migrateNode`), the engine's control building, `engine/executors/code.ts:98` | Two migration paths with different behaviour for placeholders and newer-version data; the non-control key list lives in four places |
| `codeKeyOf(type)` exported from `services/security/flowTrust.ts` | local copies in `stores/flows.ts`, `services/player/share.ts`, `services/agentTools/helpers.ts`, `utils/presets.ts` | Same one-liner four times (three added on 2026-12-03) |
| `utils/download.ts` (`downloadText`, `downloadBlob`) | `stores/flows.ts`, `services/capture/recorder.ts`, `services/player/share.ts` | Download code repeated; also takes DOM work out of the store |
| `registry/vueFlowType.ts` (`resolveVueFlowType`) | `stores/flows.ts:32`, `composables/usePersistence.ts:25` (`PERSISTENCE_SPECIAL_NODE_TYPES`), `registry/components.ts` | Three places decide a node's Vue Flow type |
| `composables/useLabelEditing.ts` | `components/nodes/BaseNode.vue`, `components/layout/PropertiesPanel.vue` (both: `isEditingLabel`, `startEditingLabel`, `saveLabel`, `onLabelKeydown`) | Same logic in both |
| `services/security/pinnedFetch.ts` | `services/media/ffmpeg.ts` (`sha256Base64`, pin table), `ai.worker.ts` (`fetchPinned`), `kokoro.ts` | Built by the runtime-pinning workstream; reused by every CDN load |
| the error fold-up loop | `ExecutionEngine.foldSubflowInstances` and its twin | Same loop twice |

## 3. The large files

Order: the stores and the engine first (they carry data and timing; the views sit on them), then the
views, then the rest when next touched. Line counts as of `post-1.10.0`.

### 3.1 `stores/flows.ts` (1,977 lines)
Target:
- `services/flowDoc.ts`: `flowStateToDoc`, `docToFlowState`, `unimportable`, `subflowParamControls`,
  `isPresetMap`/`isSceneList`, using `services/nodeData.ts` (≈ 450 lines; pure, no store).
- `stores/flows/subflowOps.ts`: pure functions over the flow list for `syncSubflowPorts`,
  `add/remove/updateSubflowPort`, `syncSubflowInstances`, `createSubflowFromSelection`,
  `unpackSubflowInstance`, `insertSubgraph` (≈ 600); the store actions call them.
- `services/flowImportExport.ts`: `importFlows`, `importFlowsWithTrustPrompt`, `whyNotImportable`,
  `promptImport` (file picker), `exportFlow`, `exportFlowFile`, `exportAllFlows`, `secretsInExport`,
  `loadSampleFlow*`, downloads (≈ 400; this is where the store does DOM work today).
- `stores/flows.ts` keeps state, getters, flow CRUD, node/edge editing, dirty/saved marks (≈ 500).
Characterization first: round trips (store → doc → store) for every node kind incl. placeholders and
subflows; import reports (counts, refusals, code disabled); subflow create/unpack/port edits with
undo; export with and without secrets. Land the fresh-ids-on-import fix (next-steps W3) in the new
import module, in its own commit.

### 3.2 `engine/ExecutionEngine.ts` (1,296)
Target: `engine/context.ts` (`createExecutionContext`, `coerceToPortType`, ≈ 160), `engine/graphIndex.ts`
(`updateGraph`'s indexing, `topologicalSort`, `getNodeInputs`, ≈ 200), `engine/frameDriver.ts` (rAF loop,
FPS cap, hidden ticker, keep-awake, visibility, `tick`, ≈ 250), `engine/dirtyMode.ts` (or removed, per the
dirty-mode decision), and the class (registration, `executeNode`, `executeFrame`, run generation,
special outputs, deferred results, ≈ 450). Optional, separate change: the engine writes node data
through an injected writer instead of importing the flows store (layering).
Characterization: the existing engine tests plus run-generation, deferred, hidden-driving and subflow
fold-up cases; a golden frame trace (order + outputs) for a few example flows.

### 3.3 `stores/ui.ts` (1,093) → `stores/controlPanel.ts`
The Control Panel (exposed controls, groups, tile layout: actions `persistControlPanel` …
`snapToControlGrid`, ≈ 500 lines) is saved flow data held in a UI store keyed only by node id. Move it
to its own store and make entries **flow-aware** (each carries its flow; lookups by flow + node), which
removes the root of the re-import bug together with W3's fresh ids. `ui.ts` keeps UI chrome (panels,
modals, selection, zoom, theme, notifications).
Characterization: the existing `ui-control-panel-layout` tests, plus expose/unexpose/reorder/groups/
layout/auto-layout, two flows sharing node ids, cross-tab replace.

### 3.4 `views/EditorView.vue` (1,810; 1,133 script)
Composables, each with tests: `useWireSuggestions` (open/pick/close, for-node), `useNodeDrop` (drag-over,
drop, add at point/centre), `useSnippetPlacement` (starter templates, placement ghost, pointer/keys),
`useClipboardActions` (delete/copy/cut/paste/duplicate, paste-as-flow), `useSubflowActions` (create from
selection + name modal, edit, unpack), `useEditorShortcuts` (the window key handler; check overlap with
`useCanvasKeyboard`). Template partial: the subflow-name modal as a component. The view keeps Vue Flow
wiring and layout (≈ 400 script).

### 3.5 `views/ControlPanelView.vue` (2,111; 812 script, 622 template, 675 style)
`useTileLayout` (drag, resize, keyboard, snap, collision), `usePerformMode`, `useScopeTiles` (canvas
drawing loop), `useOutputTiles`; tile components by kind (`FaderTile`, `XYTile`, `TriggerTile`,
`ScopeTile`, `OutputTile`, `ExposedControlTile`) with their styles. Depends on 3.3.

### 3.6 `engine/executors/clasp.ts` (1,752)
`engine/executors/clasp/connections.ts` (pool, connect/reconnect, ≈ 260), `clasp/video.ts` (send and
receive, ≈ 620), `clasp/index.ts` re-exporting today's names (tests import them). Later, optional: move
each node's executor body into `registry/clasp/<id>/node.ts` like every other category (it is the one
documented exception to co-location).

### 3.7 When next touched
- `components/modals/AIModelManagerModal.vue` (1,694): WebLLM, MediaPipe and Storage sections as
  components; model-state helpers into a composable.
- `components/layout/PropertiesPanel.vue` (1,310), `components/nodes/BaseNode.vue` (1,219): `useLabelEditing`
  (§2); BaseNode's port/inline-control computeds into `useNodeFace`.
- `components/layout/AppSidebar.vue` (1,115): node drag into `usePaletteDrag`.
- `registry/ai/shared.ts` (1,239): image-input conversion → `services/ai/imageInput.ts`; the endpoint
  client → `services/ai/endpoint.ts`; inference runner stays.
- `registry/visual/shared.ts` (1,229): state maps + GC vs the image-FX runner (`runImageFx`,
  `makeImageFxExecutor`, `compileFxMaterial`).
- `services/ai/ai.worker.ts` (1,218): per-task handlers into modules (YOLO, stems, audio-to-MIDI, VAD,
  VLM). The worker is built as an IIFE: **no dynamic `import()` inside it**; static imports only.
- `services/ai/AIInference.ts` (1,097): settings persistence vs worker routing.
- Data files (`data/flow-snippets*.ts`, `ShaderPresets.ts`) are content, not logic: leave them.

## 4. Chrome parity checklists

- **Editor:** add from palette (click, drag, drop on wire), wire + wire suggestions, copy/cut/paste/
  duplicate/delete with undo, paste flow JSON, starter template placement, subflow create/edit/unpack,
  keyboard shortcuts (`?`, Delete, ⌘Z/⌘⇧Z, ⌘D, Shift+Alt+L), Monaco typing in the Function node.
- **Control Panel:** expose from Properties, tile drag/resize/keyboard move, groups, auto-layout,
  scenes save/recall, perform mode, scope and output tiles drawing, two tabs.
- **Engine:** Play/Stop/Play on a 30-node example at 60 fps, hidden tab with Keep running, output
  window, a subflow and a Replicator, an AI node in flight at Stop.
- **Persistence/import:** reload keeps edits, export/import round trip, two tabs, a re-import.

## 5. Sizing and order

| Step | Size | Depends on |
|---|---|---|
| §2 shared pieces (except `pinnedFetch`) | S each | — |
| 3.1 `flows.ts` | M–L | §2 `nodeData`, `download` |
| 3.3 `controlPanel` store | M | — (pairs with W3 fresh ids) |
| 3.2 engine | M | — |
| 3.4 EditorView | M | — |
| 3.5 ControlPanelView | M | 3.3 |
| 3.6 `executors/clasp.ts` | S | — |
| 3.7 | S–M each | when touched |
