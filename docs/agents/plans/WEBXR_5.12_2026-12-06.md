# 5.12 WebXR: Enter VR / AR, controllers and hands (plan, 2026-12-06)

Roadmap item 5.12 (NODE_PARITY_PLAN_2026-11 §5.12: "Enter VR/AR on render-3d, plus hand tracking.
It needs a presenting render loop. L. Last."). Not started; this is the design to build from.

## The constraint that shapes it
A headset only takes drawing made inside its session's frame callback, synchronously: the XR
framebuffer is valid for that callback alone. LATCH's frames are async (`FrameDriver.runFrame`
awaits `executeFrame`, and executors may await), so the engine can't draw into an XR frame.
**So XR draws from its own loop**: `renderer.setAnimationLoop` on the ThreeRenderer's WebGLRenderer
renders the presenting Render 3D node's scene and camera as they are at that moment, at the
headset's rate (72–120 Hz) with fresh head tracking. The engine keeps running on its own clock and
mutates the same scene objects in place, as it does now. A slow graph then lowers the rate things
move at, never the head-tracking rate (which is what makes people sick).

## Shape
- **Render 3D** gains Enter VR and Enter AR buttons (and `vr`/`ar` trigger inputs) plus an `xr`
  status output ("VR not available here", "In VR", ...). The action calls
  `navigator.xr.requestSession` straight from the click (it needs the click's activation), with
  `local-floor` and optional `hand-tracking`. One session per page; pressing again, the session
  ending or Stop leaves it.
- While presenting: `renderer.xr.enabled`, the GL context made XR compatible, `xr.setSession`,
  and the draw loop above. The node's camera is the player's origin (three's XR camera is
  parented to it), so Camera 3D still places you. AR clears the background (passthrough). Render
  3D's texture output holds its last frame (no mirror in the first pass).
- **The engine while presenting:** standalone headsets stop the page's requestAnimationFrame, so
  the session takes a keep-awake hold (`FrameDriver`'s hidden-page worker clock drives frames, as
  for output windows).
- **XR Input** (`xr-input`), a new node: head position and rotation; each controller's position,
  rotation, trigger, squeeze, thumbstick X/Y and buttons A/B; each hand's 25 joints as Landmarks
  (x, y, z in metres, World-Landmarks-like, so Body → Avatar style mapping works) and Pinch as a
  trigger plus Pinch Strength. Read from each XRFrame by the draw loop into a shared module; the
  node reports the latest.

## Decisions
- Decoupled draw loop (above): the only way an async graph can present.
- Buttons on Render 3D, not a separate "XR Session" node: the session belongs to what it draws.
- No new dependency for the feature. Three's WebXRManager does the stereo.

## Verifying it
- Unit tests with a fake `navigator.xr` (session, frames, input sources, hands): session start and
  end, the draw loop rendering the current scene, the keep-awake hold, XR Input's outputs.
- In-browser with **IWER** (Meta's Immersive Web Emulation Runtime, `iwer`, MIT): a Quest 3 with
  controllers and hands emulated in desktop Chrome. A dev-only check, never in the app bundle.
- **On a headset (Quest browser, or Safari on Vision Pro for VR and hands): the maintainer's.**

Size L. Build after the post-1.15.0 work ships, or on his word sooner.

## As built (2026-12-06, post-1.16.0)
`services/visual/xrSession.ts`, Render 3D's Enter VR / Enter AR buttons and VR / AR output, the
`xr-input` node, `FrameDriver.drive()`. Changes from the design above, found reading the code:
- **The XR loop drives engine frames itself** (`engine.drive()`), not a keep-awake hold: a Quest
  stops the page's rAF while presenting but the page isn't hidden, and keep-awake acts only on
  hidden pages. `drive()` shares `runFrame`, so it never overlaps the page's own loop where that
  still runs (desktop, emulators).
- **`renderer.xr.enabled` is on only around the loop's own draw.** three swaps its XR camera into
  every render while it's on, and refuses `setSize` while presenting, so every Render 3D holds its
  last texture during a session (characters still pose). The loop rebinds the headset's target
  before drawing, since an engine frame may bind others.
- **No `vr`/`ar` trigger inputs**: a session needs the click's user activation, which a wired
  trigger (read on a later frame) doesn't have.
- **The player is placed once**, as the session begins: on Y 0 below the camera, facing its way
  (yaw only). Following a moving camera (an orbit, a ride) every frame makes people sick.
- **Hands are 21 landmarks in MediaPipe's order** (the four finger metacarpals at the wrist are
  left out), in the scene's space; Pinch is Select (2 cm on, 3.5 cm off) and Trigger is how close.
- XR Input reports one side (a Hand control: Right or Left) plus the head, all in scene space
  (through the player's placement), so X/Y/Z wire straight into Transform 3D.

Verified: unit tests on a fake `navigator.xr` (11, mutation-checked), and in Chrome with IWER
2.9.2 emulating a Quest 3 (installed in a scratch folder, served from `public/` for the check only,
never committed). Under IWER: the real Enter VR click entered; stereo draw (2 views) at the head
placed below the orbit camera; controller pose, trigger, thumbstick; hand tracking with 21 joints
and pinch on/off; leaving by the button's action, by the session ending and by Stop; no console
errors. IWER notes: in Chrome it needs `installRuntime({ forceInstall: true })` (Chrome has its own
`navigator.xr`), and while presenting it lays a full-page DIV over the page that eats clicks.

**After the review (d36c7138):** the engine frame is posted as a task after each XR frame and
capped at 60, not run inside it, so a busy flow never drops headset frames. Vision Pro's
`transient-pointer` (look and pinch) is the pinch, not a controller. Plain `local` space puts
your eyes at the camera. The canvas size and three's idle rAF loop are tidied after a session
ends (`AUDIT_2026-12-06_post-1.16.0.md`).

**Still his:** a real headset (Quest browser; Safari on Vision Pro for VR and hands), and AR on a
phone or passthrough headset.
