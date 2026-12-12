# Review of the Rust rework, 2026-12-10

> **Frozen 2026-12-11.** Open items moved to `RUST_REWORK_PLAN_2026-12.md` §7; this records what
> the reviews found and what was done about it.


What `rust-rework` holds after its first day and a half, whether it is going the right way, and
what to change. Three passes:
- an independent reviewer, given the code but not my conclusions, reading `native/` and the
  TypeScript harness against the originals;
- `cargo-mutants` over `latch-core`'s `engine.rs` and `expand.rs`;
- my own pass over direction, organisation and docs.

Branch state when reviewed: 24 commits on `origin/main` (`5eb37a58`, which hasn't moved), about
18,000 lines, no change to the app's `src/`. 130 nodes and 12 whole flows replay; CI's native job
takes 38 s on 14 MB of vectors.

## Verdict

**The direction holds.** Building the parity harness first was right:
- every claim the port makes is checked against a browser run;
- the core now runs subflows, overrides, error badges and three gallery flows over 600 frames.

**The core was sound where the reviewer checked it line by line against the TypeScript:**
- expansion, run order, coercion, soft-error precedence, override ranking, error events, number
  parsing.

**The weak point was the harness itself.** Three of its rules could let a real difference pass.
They are fixed below. Two design choices would have got dearer with every node; both are done.

## Fixed today

| # | Finding | Evidence | Fix (commit) |
|---|---|---|---|
| 1 | One node with an ulp allowance loosened the whole flow's comparison, strings included: `"0.30000000000000004"` matched `"0.3"`, `"-0"` matched `"0"`, `"192.168.0.1"` matched `"10.0.0.1"` | reviewer compiled the harness's own `tokens`/`close` and ran them; 4 of 12 flows were in that mode | the allowance spreads only along wires from the node that has it; text that only looks numeric must match exactly; a zero keeps its sign (`ecc16ab3`) |
| 2 | Missing vectors passed silently unless `LATCH_VECTORS_REQUIRED` was set | the first two `cargo-mutants` runs "missed" 174 of 196 mutants, emptying the frame loop included | missing vectors fail unless `LATCH_VECTORS_SKIP` is set (`ecc16ab3`) |
| 3 | Native `stop()` dropped error badges the runtime store keeps | a new `restart` script step (Stop, then Play) showed 180 badge mismatches | `stop()` keeps badges; the step stays in three flows (`ecc16ab3`) |
| 4 | Saved flows went through the vectors' tagged decoder: a control `{"$num": "5"}` failed the load; `formatVersion: 2.0` was refused | read | controls are plain JSON in `JSON.parse` order; any number is a version (`ecc16ab3`) |
| 5 | Lookups by id scanned every node: quadratic in the CLI and replay | 8,000 nodes, 60 frames: 20.7 s | an index: 3.6 s, with no hot spot left in a profile (`ecc16ab3`) |
| 6 | `Node`, `Clock` and `RandomSource` weren't `Send`, though plan §3.2 says they are | compiled | bound added while nothing broke it; a test keeps `Engine: Send` (`ecc16ab3`) |
| 7 | Every wire deep-copied its value, and `===` identity was lost (`changed` fired every frame on a list too large for the deep comparison) | 10,000-item array through 200 Monitors: ~220 ms a frame | arrays and objects are `Arc`-shared: the same run takes 0.18 s for 60 frames; `strict_eq`, `sameValue` and `sameList` regain their identity paths (`c7371103`) |

### Mutation testing

Once the setup was valid, `cargo-mutants` (the whole workspace's tests, vectors present) over
`engine.rs` and `expand.rs` gave:

| Mutants | Caught | Missed | Unviable | Timed out (20 s limit) |
|---:|---:|---:|---:|---:|
| 196 | 133 | **0** | 8 | 55 |

With a 150 s limit, over the core after the live engine was added (`engine.rs`, `expand.rs`,
`errors.rs`):

| Mutants | Caught | Missed | Unviable | Timed out |
|---:|---:|---:|---:|---:|
| 225 | 192 | 20 | 12 | 1 |

Every survivor now fails a unit test (`326754f8`, `e76ed7f4`, `cbcd7c22`), except six that no
test can tell apart from the correct code:
- the 0.25 s delta clamp at exactly 0.25;
- instance outputs carried across an edit (the next frame's fold rewrites them);
- `expand`'s two shortcuts for a flat graph (the same budget either way);
- the ids of expanded wires (nothing reads a wire's id).

**How to run it:** `native/README.md` notes the two setup traps.
- Point `LATCH_VECTORS` at the real vectors, since the copied tree has none.
- Pass `--test-workspace=true`, since the replay lives in another crate.

## Open, ranked

### Harness

*Update, same day:* items 1–3 are done, and so is item 4's id check:
- the grid crosses each pair of inputs (66,151 frames, all matching);
- error messages are compared, which needed one native message made exact (dispatch's destructure
  error);
- a node may skip at most 50 per thousand of its cases;
- the tables' ids are checked against the definitions.

Moving the stories beside each `node.ts` is still to do.

1. **Mixed-type pairs are never generated.**
   - The grid varies one input while the others are unset.
   - Its 12-frame stories give all of a type's inputs the same value.
   - So `add('3abc', 0.37)` or `compare(NaN, '3')` is tested only when written by hand.
   - Generating pairs over the value sets is cheap, and the likeliest source of real misses.
2. **Error messages aren't compared per node in the grid.** Only "it threw" is checked; the flow
   replay compares messages, the grid should too.
3. **Skips have no limit.** Opaque values (15 frames) and `dirty` cases (3) are skipped, and
   nothing stops that number growing quietly. Fail above a set fraction.
4. **`EXTRA`/`SEQUENCES` are plain string-keyed tables** (`grid.test.ts`, 534 lines at 130
   nodes):
   - a misspelled node or control id runs nothing;
   - fix now: check every id against its definition;
   - at 400 nodes: give each node's stories a file beside its `node.ts`, as LATCH co-locates
     everything else.

### Engine

5. **The engine is fixed once built.** It has no:
   - graph update that keeps surviving nodes' state (`updateGraph`);
   - control edit (only overrides);
   - button press (`Ctx::trig` ignores `takePress`);
   - begin/end-frame hooks (Send/Receive need them);
   - `connectedOutputs` (audio needs it).

   The editor, the WASM build, a server runtime and the control tree all need these. **This is the
   real remaining N1 work.** It matters more than the event clock.

   *Update, same day:* graph updates are done (`Engine::update_graph`, checked by
   `live-edits.latch`). Control edits are graph edits there. Presses, the frame hooks and
   `connectedOutputs` come with the nodes that use them.
6. **The WASM default clock would panic.** `SystemClock` uses `SystemTime::now()`, which panics on
   `wasm32-unknown-unknown`. Give N7 a host-supplied clock; a `cargo check` alone won't catch it.
7. **Errors are strings.**
   - `NodeError(String)` and `Result<_, String>` everywhere: a host can't tell "needs a migration"
     from "malformed" from "not ported".
   - Soft errors travel as magic `error`/`_error` output keys.

   Type the load errors before the CLI grows users. *Done the same day:* `flow::LoadError`
   (`NotLatch`, `NoFormatVersion`, `NewerFormat`, `Malformed`, `NeedsMigration`), with the
   old messages as its `Display`. Node errors are still strings.
8. **Port types are matched as strings for every wire, every frame,** with a linear search of the
   definition's inputs. Resolve them when the engine is built. This is the main remaining per-frame
   cost.

### Organisation

9. **Registration won't compose across crates.**
   - `Factory` is a plain `fn` pointer, so `latch-net` and others can't add nodes or hand them host
     services.
   - `REGISTRY` is written by hand, and `ported.json` mirrors it (a test checks they agree; an
     ad-hoc script regenerates it).
   - Test-only data (`ulps`, `TOLERANCE`) lives in the production crate.

   *Update, same day:* `latch_core::registry::Registry` exists. Crates add their node types to it
   with closures, which can carry host services; the engine takes any `Executors`. `ported.json`
   is written by `LATCH_WRITE_PORTED=1`. Rather than generate the table (a build script parsing
   source), a test fails for any `impl Node` not in it. The ulp allowances stay in the registry
   on purpose: which native nodes aren't bit-exact with V8 is what the planner (N5) will want
   when placing them.

   Before N3:
   - a registry type that crates add to;
   - the table generated from the `<category>/<id>.rs` files, as `import.meta.glob` does on the TS
     side;
   - tolerances moved to the tests.
10. **The module layout is mixed.** `inputs/mod.rs`, `subflows/mod.rs`, `debug/mod.rs` and
    `math/signal.rs` hold several nodes each; elsewhere it's one file per node. The TypeScript side
    is one `node.ts` per node since Phase 6, so split these when next touched.

    *Update, same day:* most of these mirror shared TypeScript executor files one-to-one
    (`input.ts`, `debug.ts`, `signal.ts`), so the consistent rule is one Rust file per TypeScript
    source file, now in the README. Only the subflow nodes and `spring` broke it, and both are now
    split.
11. **The docs are bloated.**
    - The plan (598 lines) mixes plan with status log ("N1 so far", "N2 so far").
    - `native/README.md` repeats the status.
    - `HANDOFF.md` is 2,436 lines.

    Proposed:
    - the plan keeps decisions and phases;
    - status lives in one table in `native/README.md`;
    - HANDOFF entries before 2026-12 move to `archive/`.

    That last move is his call.

## Direction

- **N1 isn't finished until the engine is live** (open item 5). That's next: record graph
  edits, control edits and presses in a flow's `testScript`, as Stop/Play now is, and make the
  replay apply them.
- **Then N3 (net and devices) rather than more pure nodes.** 130 of the 155 pure nodes are done. The
  other 25 wait on decisions (§8: ICU4X, the JS parser libraries) or on the live engine (presses,
  send/receive).
  - N3 needs a host-services trait and an inbox for results that arrive between frames.
  - Its parity can use recorded request/response pairs, the way draws and clock readings are
    recorded now.
- **Audio (N6) may come sooner than planned.**
  - The plan links the C++ `bellows-embedded` through its C ABI.
  - He is bringing bellows' C version to full parity, which would make a plain C library
    the thing to link: simpler to build for a Pi or an ESP32, the same `cc` crate route.
  - Which one N6 links is his call; nothing native depends on it yet.
- **Keep the branch as it is.** It touches no app code, and `main` hasn't moved, so a later merge
  is cheap. If `main` moves, rebase rather than merge, to keep the history readable.

## Second pass (2026-12-10, late night)

**Repo state:** everything is on GitHub. The local branches missing from origin
(`hotfix-1.7.2`, `release-1.13`, `spike-g1`, `toolchain-*`, the `*-pre-rebase` ones) are leftovers
of squash merges or rebases; their work is in `main` (vue-router 5, Vite 8, GPU Particles, Duck,
the player, the 1.7.1 audit fixes). `native/vectors` and `native/target` are ignored.

**Docs:**
- The plan's replay figures predated the input pairs, and it still listed `===` identity as a
  known difference. Both are corrected.
- `CLAUDE.md` now points at `native/`. It also says that changing a ported node's TypeScript
  fails CI's Native Replay until the Rust matches.

**Found in the TypeScript while scoping N3** (behaviour on `main`; nothing changed there):
1. **An HTTP Request stops the flow while it waits.** Frames never overlap (`frameInFlight`), and
   `executeFrame` awaits each node, so nothing runs until the response comes or the 30 s timeout
   ends it. The node's `loading` output is never seen as true.
   - The engine has a non-blocking path (`deferred`, `f2cf55cd`, June). Turning it on for HTTP
     was left for in-app validation and never done; no node opts in.
   - This decides N3's design: should native HTTP block, as the browser does now, or should the
     browser move to `deferred` first? His call (below).
2. **Receive sees a change a frame late, always.** A Receive has no inputs, so Kahn's sort runs it
   before any Send that can send (one with nothing wired never sends). Its change flag and
   `receiveProcessed` marks never decide anything; only `receiveLastSeen` does, the next frame.
   This is harmless, but the flag machinery is dead weight. The native port keeps it, line for
   line; breaking it shows nothing, as expected.

**Built since:** shared state with lifecycle hooks (`latch_core::shared`), and Send and Receive on
it (132 nodes). `messaging.latch` covers them; 9 of 11 deliberate breaks fail the replay. The other
two are the dead flag path from item 2, plus `gc` of processed marks, which end-of-frame clearing
makes unobservable.

**His calls, added:** HTTP blocking or `deferred` (item 1), before N3 ports any network node.

### The second independent review (same night)

A reviewer ran probe flows through both engines over the commits since the first review. Six
differences, all confirmed, all fixed, each now a flow or test that fails on the old behaviour:
1. **Identity:** Json Parse (no output cache), Join and Batch (a new list every frame), To Array
   (copied an array) lost the reference the browser keeps, so a Cue List after them never
   advanced and Changed fired every frame on large lists. Fixed in each node. `update_graph` now
   also keeps unchanged control values' references, as the editor does, and the recorder's graph
   step does the same (it had rebuilt every node's data).
2. **An instance turned into a node lost its outputs in the edit:** outputs leaving either side
   are now moved aside before either looks.
3. **A type changed and back lost its state:** the old type's state now waits (`dormant`), as
   `defineNodeState`'s per-type stores keep it.
4. **Overrides for an id not in the graph were dropped:** they are now held by id, engine-wide,
   as `overrides.ts` does, kept through Stop, and gc'd by an edit that removes ids.
5. **A file with an escaped lone surrogate didn't load:** `Flow::parse_text` falls back to
   `JSON.parse`'s rules (U+FFFD).
6. **Object Set on an array with a named key returned the same array:** it now copies, as
   `[...obj]` does.

Harness gaps closed: the probes are flows (`identity`, `edit-*`); a `clear` step with a control
that isn't a string clears nothing, as in the browser; an `opaque:` error no longer matches any
error; an id reused by a node of another type isn't compared loosely. Left as is: the registry
test checks registration only (a wrong id fails the replay anyway), and the 20,000-object Changed
probe, whose cause (1) `identity.latch` covers without 10 MB of vectors.

## The third review: maintainability (2026-12-11)

An independent read for structure rather than bugs. Ten findings; what became of each:

1. **The engine rebuilt itself on every edit and copied state back field by field**, so the next
   piece of state added would have reset on every edit. Split (`d287d3b7`): `graph.rs` is the flow
   as it runs, built without side effects, each node carrying one `NodeState` moved whole by id;
   engine-wide state lives only on the engine and is never rebuilt. Three deliberate breaks of
   the carry-over each fail the edit flows.
2. **Parity rules lived in the test files** (the tolerance table, the message bus's ends, the
   nodes allowed no outputs). Each `REGISTRY` entry now declares them (`9df3d166`). Not done: a
   separate `latch-parity` crate, premature with one node crate.
3. **A node whose id is an expanded one** (`i1/mul` beside instance `i1`) misrouted wires and made
   the first edit panic. Refused at load (`d2e561d0`).
4. **Script steps had two shapes** (objects in the files, arrays in the record) and the replay
   skipped malformed ones. One shape, parsed strictly (`8e5e8ff3`).
5. **The grid's per-node scenarios lived in grid.test.ts**, untypechecked. Each node's now sits
   in `node.vectors.ts` beside it (`0cd7cbb6`); re-recorded byte-identical.
6. **The CLI couldn't show a subflow instance; test-only items were public; the engine and the
   replay built contexts separately.** `Engine::visible`, `expand` private, and one `Env` that
   both fill with every field required (`d2e561d0`, `e2c96d77`).
7. **The docs had drifted** (node counts, "overrides come later", compare-by-value). Corrected;
   the plan's logs became a status table, and this file is frozen.
8. **JavaScript rules were copied between nodes** (SameValueZero three times, the inherited
   members twice, and the copies disagreed: Object Get read `__lookupSetter__` as undefined).
   Once each in `latch-value`; `isHigh` moved to `latch_core::trigger`; `clippy.toml` refuses the
   platform's math (`d4cc5e0d`). Object Set's scenarios now include the case (`__lookupSetter__.0`
   gives `{"0": 5}`, not `[5]`); the old list fails it.
9. **The record's types were private to each recorder.** `tests/helpers/vectorFormat.ts`.
10. **Documents are parsed twice** (`serde_json`, then `latch_value::json` on failure). Left as
    is; noted in the plan.

