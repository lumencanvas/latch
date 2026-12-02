# Pose-solver spike (parity plan 6.7), 2026-12-02

Question (parity plan §9 table, roadmap 1.11): MediaPipe Pose landmarks onto an avatar with
**kalidokit** (MIT, last published 2022-05) or **our own** solver on the normalized skeleton
(`@hackbuild/rig` naming, `@hackbuild/ik`'s aim idea). Decide after the spike.

## Method

A round trip on the test skeleton (`tests/helpers/avatarSkeleton.ts`: normalized bones, identity
rest, facing +Z, legs, feet, finger bases). Pose it (torso twisted and leaning, head turned and
tilted, both arms and a knee bent), write the 33 MediaPipe world landmarks that pose would give
(hip-centred, y down, z away from the camera; ears and nose from the head's frame), reset every bone,
solve, and compare each limb's world direction and the hips, chest and head frames with the truth.
Kept as `registry/characters/avatar-pose/solve.test.ts`.

## Our solver (`avatar-pose/solve.ts`, ~150 lines)

- Hips and chest frames from the hip and shoulder lines (up = hips to shoulders), shared over spine,
  chest and upper chest; the head frame from the ears and nose, shared over neck and head.
- Each limb bone turned the shortest way so its rest direction (toward its child) lies along the
  segment between its two landmarks, in its parent's current frame.
- Landmarks under a visibility threshold leave their bones alone.

| | Exact landmarks | 1 cm noise |
|---|---|---|
| Limbs (12 segments) | **0.00°** each | mean < 6° |
| Head | **0.00°** | — |
| Hips / chest | 5.5° / 3.5° | < 12° |

The torso error is the input's ambiguity: four points give the chord from hips to shoulders, not how
a lean splits between the pelvis and the spine. Limb directions are exact regardless, because each is
matched in its parent's actual frame.

## kalidokit on the same landmarks

- It doesn't import in Node's ESM (directory imports in `dist/index.js`); its bundled
  `kalidokit.es.js` does.
- `Pose.solve(lm3d, lm2d, { runtime: 'mediapipe', enableLegs: true })` returns Euler angles per bone,
  written for VRM 0.x rigs (facing −Z) and its own three-vrm example's rigging code.
- Applied to the normalized skeleton under all eight combinations of side mapping (it treats the
  image as mirrored), axis conjugation (−Z vs +Z facing) and Euler order, the best was **50° mean
  limb error (max 84°)**, hips 34.5°. Some of that is adaptation; closing it would mean reproducing
  its example's per-bone offsets and clamps for a format LATCH doesn't use.

## Decision

**Our own solver.** Exact on limbs and head by construction, works on any avatar LATCH loads (every
rig now has the normalized skeleton), no unmaintained dependency, ~150 lines with a round-trip test.
`@hackbuild/ik` stays for what needs IK (end effectors without the middle joint: hands from hand
tracking, feet planting), not for full-body landmarks.

**Unverified here:** the live axes (MediaPipe world landmarks' signs) need a camera, so the maintainer
checks them; Mirror switches sides. Possible later: forearm twist from the hand landmarks, hip height
from the 2D landmarks (crouching), a calibration pose.
