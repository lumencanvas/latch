# LATCH agent and maintainer docs

Material for coding agents and the maintainer: the running session log, plans, audits, strategy
and dated snapshots. It isn't user documentation; that lives in [the public docs index](../README.md).
This index says what's **current and governing** vs. **historical/dated reference**. Moved here
from `docs/` on 2026-11-29 with its layout unchanged, so links between these files still work.

> Naming note: the product is **LATCH**. "CLASP" is only the first-party realtime-connectivity
> protocol/service (`@clasp-to/core`), surfaced as the `clasp` node category — not the app.

---

## Start here

| Doc | What it's for |
|-----|---------------|
| [architecture/ARCHITECTURE.md](../architecture/ARCHITECTURE.md) | How the engine, registry, stores, and services fit together (v2.0). |
| [architecture/NODE_SPEC.md](../architecture/NODE_SPEC.md) | The `defineNode` contract, ports/controls/`ui` schema, executor + lifecycle (v2.0). |
| [nodes/contributing.md](../nodes/contributing.md) | **Author a node** — the practical guide (60-second quickstart, nodesets, drop-in categories, testing). |
| [nodes/README.md](../nodes/README.md) | The node **reference catalog** (every built-in node, by category). |
| [HANDOFF.md](HANDOFF.md) | The running session log, newest first — the source of continuity. |

## Node authoring & reference

- [nodes/contributing.md](../nodes/contributing.md) — the authoring guide.
- [nodes/README.md](../nodes/README.md) — the catalog; per-category files (`nodes/math.md`, `nodes/audio.md`, …).
- Behavior is **co-located**: each node is `registry/<cat>/<id>/node.ts` (Workstream B moved executor
  bodies inline for 3d/audio/visual/ai/connectivity; `clasp` is the documented store-coupled exception).

## Governing specs & plans (current)

- [plans/RUST_CORE_EVERYWHERE_2026-12-25.md](plans/RUST_CORE_EVERYWHERE_2026-12-25.md) — **the plan now**: the Rust core as the one runner (browser host, phases, measured speeds), TypeScript nodes kept.
- [AUDIT_2026-12-25.md](AUDIT_2026-12-25.md) — **where things stand**: the two engines, parity, structure, docs, what's left and the open decisions. The Rust work's plan is [plans/RUST_REWORK_PLAN_2026-12.md](plans/RUST_REWORK_PLAN_2026-12.md); [HANDOFF.md](HANDOFF.md) has the latest sessions. (The 12-03 work order, [plans/NEXT_STEPS_2026-12-03.md](plans/NEXT_STEPS_2026-12-03.md), predates the Rust work.)
- [plans/ROADMAP_2026-12.md](plans/ROADMAP_2026-12.md) — **the plan of record**: order, releases and
  the maintainer's decisions (§6). Its §2 status tables were last true on 2026-12-01; for current status
  read [plans/STATUS_2026-12-03.md](plans/STATUS_2026-12-03.md) (every plan and parity, checked against the code).
- [plans/NODE_PARITY_PLAN_2026-11.md](plans/NODE_PARITY_PLAN_2026-11.md) — the design reference for each node
  item (§5); against TouchDesigner, Max, Pd and Node-RED. [plans/PARITY_CHECK_2026-12-02.md](plans/PARITY_CHECK_2026-12-02.md) checks the gap list.
- [plans/EXTENSIBILITY_ARCHITECTURE_2026-06-28.md](plans/EXTENSIBILITY_ARCHITECTURE_2026-06-28.md) — the extensibility design + risk register.
- [plans/POLICIES_2026-06-28.md](plans/POLICIES_2026-06-28.md) — the frozen-contract / versioning policies.
- [plans/FILE_FORMAT_SPEC_2026-06-28.md](plans/FILE_FORMAT_SPEC_2026-06-28.md) — the `.latch` file format.
- [plans/SECURITY_MODEL_2026-06-28.md](plans/SECURITY_MODEL_2026-06-28.md) + [SECURITY_MODEL_IMPL_2026-07-01.md](plans/SECURITY_MODEL_IMPL_2026-07-01.md) — the custom-node trust model.
- [plans/DECLARATIVE_UI_NODEVIEW_DESIGN_2026-07-01.md](plans/DECLARATIVE_UI_NODEVIEW_DESIGN_2026-07-01.md) — the `ui` schema / NodeView design.
- [plans/MODEL_REGISTRY_IMPL_2026-06-30.md](plans/MODEL_REGISTRY_IMPL_2026-06-30.md) · [CONNECTION_HANDLE_IMPL_2026-06-29.md](plans/CONNECTION_HANDLE_IMPL_2026-06-29.md) — the model/connection subsystems.
- [plans/SUBFLOW_RUNTIME_2026-11.md](plans/SUBFLOW_RUNTIME_2026-11.md) — subflows (built; the June
  [SUBFLOW_REBUILD_SPEC](plans/SUBFLOW_REBUILD_SPEC_2026-06-28.md) is its background).
- [plans/WEBMCP_PLAN.md](plans/WEBMCP_PLAN.md) — agent access (phases 0–2 and 4 built) · [plans/G1_BUFFERS_GPU_COMPUTE_2026-12.md](plans/G1_BUFFERS_GPU_COMPUTE_2026-12.md) — buffers and GPU compute (built).
- [plans/BLE_DEVICE_MANAGER_2026-07-13.md](plans/BLE_DEVICE_MANAGER_2026-07-13.md), [plans/BELLOWSJS_EVALUATION_2026-07-13.md](plans/BELLOWSJS_EVALUATION_2026-07-13.md),
  [plans/AI_MODELS_PLAN_2026-11.md](plans/AI_MODELS_PLAN_2026-11.md), [plans/MODERNIZATION_PLAN_2026.md](plans/MODERNIZATION_PLAN_2026.md) — built or nearly; what's left is in the status doc.

## Strategy & positioning

- [strategy/README.md](strategy/README.md) — index; `00`–`06` cover repo orientation, competitor landscape,
  developer experience, visual-programming limits, personas, differentiation/roadmap, and an adversarial
  self-audit. Positioning is **open / durable / accessible** — not performance (see `05`/`06`).

## Handoff

- [HANDOFF.md](HANDOFF.md) — the running log, newest first: start a session from its top entry.
- [handoff/NEXT_SESSION_KICKOFF.md](handoff/NEXT_SESSION_KICKOFF.md) — the prompt to start a fresh session (2026-12-03).
- `handoff/SESSION_HANDOFF.md` and `archive/NEXT_SESSION_KICKOFF_2026-07.md` are July snapshots (historical).

## Historical & dated reference

Kept in place (cross-referenced from HANDOFF / other docs), but **dated snapshots** — read for provenance,
not current truth:

- Audits: `AUDIT_2026-06-14/16/19/28.md`, `A11Y_APP_AUDIT_2026-07-03.md`, `VISUAL_SYSTEM_AUDIT.md`,
  `MODERNIZATION_ASSESSMENT_2026-06.md`.
- `plans/ROADMAP_2026-06-28.md` (June's roadmap) and `NODE_LIBRARY_REVIEW_2026-06-18.md` (June's node
  backlog): superseded by the December roadmap and the parity plan.
- Older plans under `plans/`: `MASTER_PLAN.md`, `PHASE_0_FOUNDATION.md`, `UI_REDESIGN_PLAN.md`,
  `UX_ANALYSIS.md`, `NODE_CONSOLIDATION_PLAN.md`, `POLISH_*_PLAN.md`, `EDITOR_COMPONENTIZATION_PLAN.md`,
  `AI_WEB_WORKERS_PLAN.md`, `OPENCV_WORKER_MIGRATION_2026-06-26.md`, `VISION_NODES_PLAN_2026-06-22.md`,
  `POLISH_AND_ARCHITECTURE_PLAN_2026-06-28.md`.
- [archive/](archive/) — superseded docs with no inbound references (`CLASP_HANDOFF.md`,
  `connection-manager-plan.md`).
