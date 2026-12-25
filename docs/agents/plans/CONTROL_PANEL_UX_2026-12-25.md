# The Control Panel: what was wrong, what's fixed, what to build (2026-12-25)

He asked how the Control Panel's UI/UX and operation could improve, after a Trigger tap there
didn't fire his printer (#45). Method: read `views/ControlPanelView.vue`, `stores/controlPanel.ts`,
the tile components, the scene and binding code; then in Chrome, one flow with every tile type
(Slider, Knob, Trigger, XY Pad, LFO, Keyboard, Synth, Envelope, EQ, Wavetable, Monitor,
Oscilloscope, Main Output, Constant, three exposed Noise controls), driven and measured on the
Rust core, at desktop width and at 390 px.

The code is the same on main and `rust-rework`, so the fixes are PRs on main (his to merge),
cherry-picked here.

## 1. Fixed (PRs #46–#50, each with tests that fail on the old code)

| PR | What was wrong | Since |
|---|---|---|
| #46 | **The XY Pad tile never moved its node.** It wrote `x`/`y`; the node reads `normalizedX`/`normalizedY`. In Chrome the tile showed X 0.85, the node output 0.5. **The Synth tile's Cutoff and Resonance did nothing** (`filterCutoff`/`filterResonance`, not the node's `cutoff`/`resonance`), its menu had 6 of 18 sounds, its ranges were its own. The Synth tile now reads the sounds, the knobs per sound and the ranges from the node (`SynthTile.vue`). | Jan 2026 (the XY keys); the Synth list since the sounds grew |
| #47 | **Labels hidden** on the Keyboard, Envelope, EQ and Wavetable tiles: widgets were sized as if there were no label row, so flex squeezed it to 0 px. **Play moved every tile** (the live value was a chip in the flow); empty chips on tiles with no single output; under an exposed control the chip showed the node's output. Widgets are sized to the room under the label; the live value sits in the label row's corner, only where it means something. | long-standing |
| #48 | **The panel's own tiles couldn't be mapped** to MIDI or a key (right-click worked only on single exposed controls). Faders, knobs, triggers, XY readouts, LFO and Synth knobs now open the mapping menu. A right-click no longer presses a trigger or drags a fader on its way to the menu. Stacked on #46. | since mapping (2.4) |
| #49 | **Knobs couldn't be turned with a finger**: `RotaryKnob` was mouse-only, and a touch drag sends no mouse events. Pointer events with capture now; two fingers, two knobs. | always |
| #50 | **Scenes skipped the tiles**: a scene saved only exposed controls, so recalling one left the faders, pads and Synth where they were; a panel of only tiles couldn't save one ("Expose controls first"). A scene now holds what each tile sets (`utils/controlPanelTiles.ts`, shared with the panel). **His call**: this changes what a scene does. | since scenes (2.3) |

Also on `rust-rework` only: the BLE not-paired message from #44 read "The printer not paired";
it's "isn't paired" now (pushed to #44), and the Rust Muse, Buzz and printer nodes say the same
(CI's native replay failed on the difference).

## 2. What to build next, ranked

Each is a proposal; sizes are rough (S a day or less, M a few days, L a week or more).

1. **Play the panel from a phone (L).** The roadmap says phones are performers, but a phone can only
   play a flow running on the phone. A "Open on phone" button would show a QR code; the phone
   opens the panel (tiles and scenes only, no editor), and its writes travel to the laptop's flow
   over the CLASP relay the app already uses. Needs: a pairing code (the link alone mustn't let
   anyone control the flow), writes limited to the panel's controls (the same rule as scenes and
   mappings), latency checks on a real network. #49 was the prerequisite for touch.
2. **Edit the panel from the panel (M).** Today a tile can't be hidden (every Slider or Monitor in
   the flow shows, wanted or not), an exposed control can't be removed or renamed there, and
   exposing one means Editor → select node → Properties → crosshair. In Edit Layout: a hide (×)
   on each tile with a "Hidden" tray to bring tiles back, rename for exposed controls, and an
   "Add control" picker listing the flow's nodes and their controls. Saved data: an optional
   `hidden` on a layout entry (older builds would show the tile; nothing breaks).
3. **Less chrome (S–M).** Three bars sit above the tiles (app header, the panel's title bar, the
   Scenes bar): at 390 px that's about 260 of 760 px. Play/Stop appears twice (app header and
   footer), and "Back to Editor" repeats the header's Editor tab. Proposal: the panel's title,
   LIVE and Edit Layout move into one slim bar with the scenes as chips beside them; the footer
   keeps only what the header lacks (fps, tile count) or goes.
4. **Pages or groups (M), or delete the dead code (S).** Big flows are one long scroll. The store
   carries groups that nothing uses (`controlPanelGroups`, `getControlsByGroup`,
   `reorderControls`, and a localStorage key), plus other unused actions
   (`toggleControlPanelEditMode`, `snapToControlGrid`, `checkCollision`, `getDefaultSize`,
   `getNodeTypePriority`, `getControlLayout`, `updateControlLayout`, `removeControlLayout`,
   `updateExposedControl`; only tests call them). Either build pages on them or remove them.
5. **Tiles declared by their nodes (M).** #46's bugs came from hand-built tiles drifting from their
   nodes. E4's `performance` declaration exists but only Constant uses it. Moving each hand-built
   tile into its node (as `performance.ui`, or a tile component the node names) keeps a tile and
   its node in one place, and gives custom nodes tiles for free. `controlPanelTiles.ts` (#50) is
   the list that would shrink.
6. **Playable numbers (S).** An exposed number without a range renders as a text field (Noise's
   Frequency): fine on a laptop, useless on a phone. A drag-to-scrub number, or a knob with a soft
   range from the value, on the panel.
7. **Show what's mapped (S).** Nothing on a tile says it's mapped to MIDI or a key; a small badge,
   and a "map mode" in Edit Layout (tap a tile, move a MIDI control).
8. **Keyboard tile notes at low fps (S).** `handleKeyboardNoteOn` sets `noteOn` and clears it 50 ms
   later; under 20 fps a frame can miss it (the class of #45's trigger bug). Hold it until a frame
   has run.
9. **The grid on phones (S).** Cells are a fixed 60 px; at 390 px the grid is 5 columns and leaves
   the right edge empty. Scale the cell to fill the width.

My recommendation: 3 and 9 together first (small, every visit feels it), then 2, then 1 (the
feature that changes how the panel is used live), with 4's dead code removed whenever the store is
next touched.

## 3. Seen working

- In Chrome: Edit Layout's overlay and Auto Layout, the re-pack at 390 px ("re-packed for this
  screen"), the Monitor and Oscilloscope tiles while playing, the mapping menu on a fader, a scene
  holding every tile and recall moving the XY Pad back (after #46–#50, on the core).
- Covered by the existing tests, not tried by hand this time: drag, resize and keyboard moves,
  multi-touch on faders and XY pads, the Trigger hold (#45), perform and kiosk modes.
