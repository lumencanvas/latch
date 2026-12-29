/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, on, timed } from '../../../../../tests/helpers/vectorScenarios'

// Points on the axis (no spread), so a player on it meets them: hits with a cooldown, the speed-up
// from points passing and its reset by a hit, Reset and Paused.
const onAxis = { spreadX: 0, spreadY: 0, count: 6, length: 12, end: 2, speed: 20, accel: 0.5, maxSpeed: 30, hitCooldown: 0.2, playerRadius: 0.3 }

export default defineVectors({
  sequences: [
    timed(24, 1 / 20, onAxis, (f) => ({ inputs: { playerX: 0, playerY: f % 5 === 0 ? 3 : 0, playerZ: -2 + (f % 4) } })),
    timed(16, 1 / 30, { ...onAxis, direction: 'down' }, (f) => ({ inputs: { playerY: -(f % 6), reset: on([5, 11])(f), paused: f >= 8 && f < 10 } })),
    timed(12, 0.05, { ...onAxis, direction: 'up', count: 3000 }, (f) => ({ inputs: { playerZ: f % 2 ? 0 : null, speed: f } })),
    // A cooldown under its floor (0.05): the player leaving and returning each frame hits again.
    timed(14, 1 / 60, { ...onAxis, hitCooldown: 0.01, count: 40, length: 4 }, (f) => ({ inputs: { playerX: f % 2 ? 0 : 5, playerZ: 0 } })),
    timed(10, 0.2, { ...onAxis, direction: 'away', spreadX: 4, spreadY: 2, sizeMin: 2, sizeMax: 0.5 }, (f) => ({ inputs: { playerX: f % 3 === 0 ? '1' : 0.5 } })),
  ],
})
