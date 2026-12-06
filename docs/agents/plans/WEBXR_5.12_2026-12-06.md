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
