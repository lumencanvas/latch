# 5.11 Physics: Physics World and Physics Body (2026-12-06)

Roadmap item 5.11 (NODE_PARITY_PLAN_2026-11 §5.11; library choice §E: `@dimforge/rapier3d-compat`,
Apache-2.0, wasm inlined, no CDN). `collide-3d` stays: it is the cheap point-against-many test.

## Shape
- **Physics World** (`physics-world`) makes a Rapier world and steps it, once per frame before its
  bodies run (they're downstream of its `world` output). Fixed 1/60 s steps from the frame's time ×
  Speed, at most four a frame (a stall doesn't make it run ahead), Speed 0 pauses. Gravity X/Y/Z
  (wirable: tilt a phone, tilt the world). Floor on by default: an invisible ground at Floor Y, so
  a first flow is Box → Body → Scene. Reset makes the world anew; every body starts again.
- **Physics Body** (`physics-body`) gives one 3D object a body in a world. Moves: Falls (dynamic),
  Stays (fixed: walls, ramps; follows its position if you move it), Follows (kinematic: goes where
  its position is set each frame and pushes falling bodies: a hand-tracked paddle). Shape: Box or
  Ball fitted to the object's bounds, Hull (its convex hull), Mesh (its exact triangles: Stays or
  Follows only, since a falling triangle mesh has no inside). Mass, Bounce, Friction, Drag (air: slows a fall too), Spin
  Drag (rolling resistance: Rapier has none, so a ball on a flat floor rolls for ever without it;
  default 0.05, Unity's angular drag), Upright
  (no tipping), Fast (continuous collision: Rapier already stops a fast ball at fixed walls and
  meshes, but without it the ball passes through a thin body that moves; probed). Push
  (trigger) adds Push X/Y/Z m/s whatever its mass. Outputs the object (moved), X/Y/Z, Speed, Hit
  (a contact starts), Touching, Force (largest contact force this frame: louder sounds for harder
  hits).
- New port type `physics` (World → Body only), like `device`.

## Decisions
- A world is wired, not implicit: World → each Body. The step then runs before the bodies read it,
  in the same frame the scene draws, and two worlds can run side by side.
- A falling body starts where its object is when it's made (or Reset). Moving the object's position
  later moves where it starts again; it doesn't teleport a falling body (an LFO on it would be a
  kinematic body without velocity). Position and rotation are tracked apart: primitives write their
  position every frame but never their rotation.
- A body's Bounce is what it gets (restitution combine Max; the floor has 0), and its Friction too
  (combine Min against the floor's 1), so a lone ball on the floor behaves as its controls say.
- Shapes are fitted in the object's own frame, scaled by its scale; a new geometry (a primitive's
  size changed) or scale refits the collider on the same body, which keeps moving (an object
  pulsing with the music still falls; a new collider each time, since Rapier 0.21's `setShape`
  doesn't change what it collides as, and contacts carry over so a refit isn't a new Hit). A shape
  Rapier can't make (the hull of a zero-size box, the mesh of a line) is a box, with a note. The body treats the object's local position as
  world space: wire it straight into Scene 3D or a Group 3D that isn't moved.
- Stop puts a falling object back where it started, so the next Play starts there too (a loaded
  model isn't moved by its loader again).
- Rapier (4.3 MB with its wasm inlined) loads with the first physics node, through `lazyModule`.

## Later (not in this pass)
Joints, sensors (a trigger volume), spawning copies, instanced bodies (many balls from one node),
character controller, raycasts. Each would be its own node on the same `physics` port.
