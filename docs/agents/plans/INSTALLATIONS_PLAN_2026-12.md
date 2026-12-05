# Installations: DMX, kiosk, desktop updates and a bundled CLASP (2026-12-04)

The maintainer's word, 2026-12-04, after 1.11.0 shipped and Apple's agreement was signed:

> the player doesnt need its own domain right now. also do whatever makes sense for those other
> things. i dont think we need to worry about live2d license … dmx over serial is a good thing to
> add. as well as desktop having dmx the other way and the whole clasp stuff. which down the line we
> can probably bundle a clasp server with the electron app so one could run their own clasp with all
> the protocols enabled and automatically patched thru on the apropiate nodes etc.

The decisions he left to "whatever makes sense" are in the roadmap's §6 (rows 32–39). This plan
covers the order and the design.

## What exists (checked 2026-12-04)

- **LATCH:**
  - Web Serial in the Serial node and CONDUYT; the desktop app answers `select-serial-port` with
    its own device chooser (`src/main/deviceChooser.ts`).
  - `platform.ts` already names a `dmx` capability (desktop only, "requires the desktop app") that
    nothing uses.
  - Ten CLASP nodes on `@clasp-to/core` 4.3, connecting to a router the person runs.
- **CLASP v4.5.0 release assets:** per platform (mac arm64/x64, Windows x64, Linux x64) a tarball
  with two programs:
  - the `clasp` CLI, whose `server` command runs a router;
  - `clasp-service`, the bridge program the CLASP Bridge desktop app spawns. It takes JSON over
    stdin/stdout: `create_bridge {type, config}`, `send_signal`, `delete_bridge`, `health_check`;
    signals come back as `{type:'signal', …}`.
- **Gaps in that release** (CLASP repo, not ours to change without asking):
  - `clasp-service` is built with its default features: OSC, MIDI, Art-Net, MQTT, WebSocket and
    HTTP. **USB DMX (`dmx`) and sACN are compiled out**; its `full` feature has them.
  - The CLI's `clasp bridge <type>` only prints a hint; there is no Art-Net, DMX or MIDI CLI command.
    Bridging goes through `clasp-service`.

## Order

Each release gets one cold review and ships on the maintainer's word.

### 1.12.0 "installations": desktop updates, DMX, Character Chat items

Re-ordered 2026-12-04 while building: kiosk moved to 1.13.0. 1.12.0 carries the updater, and
every desktop install has to take one release by hand before updates reach it, so it ships as soon
as it's reviewed.

1. **Desktop updates.** Desktop users are on 1.5.0, so nothing below reaches them until this ships.
   - **The notice:** main checks GitHub's latest release once a day and at launch, and the app says
     "LATCH x.y is available".
   - **macOS:** installs it itself with Electron's `autoUpdater` from update.electronjs.org (signed
     zips are already published). Restart when the person chooses.
   - **Windows and Linux:** they ship zips/deb, not Squirrel, so they get a Download button that
     opens the release page. The URL is checked to be on github.com/lumencanvas/latch.
   - Decision 12 already said yes.
2. **DMX Out over Web Serial** (web and desktop).
   - **Node:** `dmx-out` in outputs. Inputs: Channels (a list of up to 512 values, 0–255), Start
     address, Blackout, Connect. Settings: interface and rate (default 40 Hz).
   - **Interfaces:**
     - Enttec DMX USB Pro framing (label 6; also DMXKing ultraDMX and other "Pro-compatible" ones).
     - Open DMX: FTDI raw, 250,000 baud, 8N2, a break before each frame through `setSignals`.
   - **Behaviour:**
     - Holds the last frame between changes and keeps sending at the rate (fixtures time out
       otherwise).
     - Blackout on Stop: zeros are sent, then the port is closed.
     - The port is kept per node with `resourceKey` (see memory: per-node resources).
   - **`dmx-fixture` helper:** a colour/dimmer/position to channels at an address, so people don't
     hand-build channel lists. RGB, RGBW, dimmer and pan/tilt profiles; output is a list Merge
     can combine.
   - **DMX In** (Enttec Pro label 5, receive) follows if cheap; else 1.13.
3. **Kiosk mode and K1** (desktop): **moved to 1.13.0**, below.
   - **Settings:** a "Kiosk" section with:
     - the flow;
     - the display for its Main Output;
     - start in kiosk at launch;
     - open at login (`app.setLoginItemSettings`).
   - **Also starts from:** the `--kiosk <flow name or id>` launch flag.
   - **Kiosk:**
     - opens the flow, plays it, puts its Main Output fullscreen on that display;
     - keeps the machine awake (`power.ts`) and runs when hidden;
     - hides the editor;
     - exits only by a held key chord (Ctrl/Cmd+Shift+Q for 2 s), so a visitor can't quit it.
   - **Watchdog (K1):**
     - a renderer crash (`render-process-gone`) or a frame loop stalled for 10 s reloads the
       window and plays again;
     - restarts are counted and rate-limited (5 in 10 minutes, then it stays down and shows why).
   - **Soak harness:** a test that runs the engine's frame driver for many simulated hours on
     example flows and checks memory and handles stay flat.
4. Character Chat's two audit items (input quota, card size cap). Dirty mode stays off (decision 33); deleting it is W6.

### 1.13.0 "kiosk": item 3 above

Adds one thing found while planning it. The desktop app keeps serial, HID and Bluetooth grants for
the session only, by design, so a restarted kiosk couldn't reopen its DMX interface or Stream Deck.
Kiosk adds remembered devices:
- only devices the person picked in the chooser;
- listed in Settings, where they can be forgotten;
- reopened only for the kiosk flow.

This goes in that release's cold-review brief.

### 1.14.0 "desktop CLASP"

The bundled router, with bridges patched through to the nodes. "Down the line" in his words, so
it comes after 1.12. A spike comes first.

**Spike done 2026-12-04** (`CLASP_BUNDLE_SPIKE_2026-12-04.md`): the CLASP release has no router
binary (`clasp server` is a JSON bridge, not the router `@clasp-to/core` speaks to). Bundling waits
on a CLASP release that ships `clasp-router`; the maintainer decides.

- **Bundling:**
  - The packaging step fetches the CLASP release tarball for the target, checks its SHA-256 (pinned
    in a manifest, decision 30), and puts `clasp` and `clasp-service` in `extraResource`.
  - macOS signs and notarizes them with the app; the spike checks that `osxSign` signs them with
    the hardened runtime, then one tagged run proves notarization.
- **Running it:**
  - Off until the person turns it on: Settings → Local CLASP.
  - Main spawns `clasp server` on 127.0.0.1:7330 and `clasp-service`, with fixed paths and
    arguments built in main. The renderer can only ask for start/stop and bridge configs, which
    main validates against a schema (IPC allow-list, like `outputWindows.ts`).
  - Main forwards `clasp-service` signals into the router (a Node CLASP client in main), as the
    CLASP Bridge app's `router-connection.js` does.
  - Both programs are stopped on quit and restarted with a back-off if they die.
- **LAN:**
  - Binding beyond localhost is a separate toggle and turns on the router's authenticated mode.
    A token is made for the person, and the Connections panel shows it.
  - Bridges that listen (HTTP, a WebSocket server, OSC in) say which port they open.
- **Patched through:**
  - When Local CLASP runs, a "Local CLASP" connection exists and CLASP nodes default to it.
  - Each bridge publishes under its own prefix (`/artnet/…`, `/osc/…`, `/midi/…`, `/mqtt/…`), and
    the CLASP nodes' address field suggests the live addresses (the router's `query`).
  - DMX Out gains an "Art-Net (desktop)" interface, which sends through the Art-Net bridge.
  - DMX In gains Art-Net in.
- **Asks for the maintainer when we get there:**
  - A CLASP release whose `clasp-service` is built with `full` (sACN, USB DMX, Socket.IO), so
    "all the protocols" holds.
  - Whether to add a Linux arm64 target.
  - These are CLASP repo changes.

### Then

- **Live2D avatar** (decision 34: no licence worry, it reads their format):
  - Cubism Core is loaded at runtime from Live2D's own CDN, pinned by SHA-256, never bundled
    (decision 30).
  - **Decided 2026-12-05:** host it with the app ("its fine if we host that live2d file").
    What was checked: the only official URL,
    `https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js`, has no version in it
    and is served `cache-control: no-cache, no-store` (CORS `*`, 207 KB, SHA-256 today
    `25ae938cb4fe282ce189b357bcc97e603d1e1f7ec78bf04150d401c23cdc792f`). A pinned hash breaks
    whenever Live2D updates the file. Options: pin it anyway and say "Live2D updated its Core;
    update LATCH" on a mismatch; self-host it (its header calls it "Redistributable Code", but
    decision 30 says don't self-host); or an npm mirror pinned by version (unofficial). The
    Cubism Web Framework (the WebGL renderer) isn't on npm either: it would be vendored.
  - **Built 2026-12-05 on `release-1.14.0`** (Live2D node, `registry/characters/live2d/`):
    - Core is served from `public/vendor/live2d/core/`: the CDN file above, which is **Core
      5.1.0** (`csmGetVersion` 0x05010000).
    - The Framework is vendored at **5-r.4** (`src/renderer/vendor/cubism-framework/`,
      `scripts/vendor-cubism-framework.mjs`), not the newest 5-r.5. From 5-r.5-beta.1 it calls
      Core 6.x (`csmGetMocVersion` with one argument), which only the Cubism SDK for Web download
      has, behind Live2D's licence click-through: loading a model failed with "reading
      'byteLength'". 5-r.4 reads models up to Cubism 5.2; 5.3's blend modes need Core 6. Moving
      up: the maintainer downloads the SDK, Core 6 goes in `public/vendor/live2d/core/`, re-vendor,
      adapt `runtime.ts` (steps in the vendor README).
    - The model is the person's own: a .zip of the exported folder, or a .model3.json URL.
    - It renders to its own WebGL canvas, handed on as a texture (1280 × 720 by default, as the
      generators). Face Mesh, Lip Sync, Bellows Speak, Speech Actions and Params drive it. Blend
      gained an `over` mode to put it on a background.
    - Three examples load Live2D's Natori sample from GitHub (Hiyori until the maintainer asked for
      an older character, before release): Live2D Face Puppet, Natori Talks, Natori Hears You.
      Pose's World Landmarks move the arms of known rigs (`ARM_RIGS`; Natori's set A).
  - **Shipped in 1.14.0** (2026-12-05). The arm fix is 1.14.1 (`AUDIT_2026-12-05_1.14.0-release.md`).
  - **Not built: DMX In** (item 2 above, "if cheap"). Dropped from 1.12.0 without a note; see the
    audit. The maintainer's "desktop having dmx the other way" was taken as Art-Net/sACN through
    the bundled CLASP (decision 35), which he set aside.
- **The rest of `NEXT_STEPS_2026-12-04.md` "After 1.11.0":**
  - Depth to 3D, then Splats;
  - W6 (tests, lint warnings, TypeScript 7);
  - MediaPipe tasks 1.x;
  - Character memory;
  - gestures that return to idle.

## Security notes

- **Web Serial:** DMX needs nothing new. Ports are chosen by the person through the existing
  chooser.
- **Kiosk:** it changes the window (fullscreen, no menu) and the login item. It adds no IPC
  beyond start/stop kiosk and reading the kiosk settings. A flow in kiosk still follows the import
  trust rules: a flow whose code nodes are disabled stays so.
- **Bundled CLASP:**
  - Child processes come from the app bundle only, with arguments built in main.
  - Nothing listens until the person turns it on, and nothing listens beyond localhost without
    a token.
  - These go in the 1.13 cold review's brief.
