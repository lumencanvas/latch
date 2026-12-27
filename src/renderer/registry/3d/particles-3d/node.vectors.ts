/**
 * This node's own scenarios for the vector recorders (see tests/helpers/vectorScenarios.ts).
 * Natively three.quarks' system is compiled in, there from the first frame; the recorders load it
 * first so the app's runs are past the frames before it arrives too. On its own the node is in no
 * scene and never steps, so these check what it builds: its group, renderer, emitter and batches
 * as settings change (a batch per blending, Glow off and back on returning to the first). The
 * particles themselves are checked by native/flows' particles-*.latch and the gallery's Spark
 * Fountain, where Scene 3D holds them.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { quarks } from '@/services/visual/quarks'

const at = (controls: Record<string, unknown>, inputs: Record<string, unknown> = {}): Step => ({ inputs, controls })

export default defineVectors({
  prepare: () => quarks.load(),
  sequences: [
    // Glow off makes a second batch; back on, the first takes the system again.
    [at({}), at({ glow: false }), at({ glow: false }), at({ glow: true }), at({ glow: false, rate: 5 })],
    // Every setting that rebuilds, and the ones that don't (Rate, Burst, position).
    [
      at({ shape: 'sphere' }),
      at({ shape: 'point', gravity: 2 }),
      at({ shape: 'point', gravity: 2, rate: 300 }, { burst: 1, posX: 1, posY: -2, posZ: 0.5 }),
      at({ shape: 'point', gravity: -1.5, spread: 60, lifetime: 0.5 }, { burst: 0 }),
      at({ shape: 'cone', speed: 0, size: 3, endSize: 0, startColor: 'tomato', endColor: 'rgb(10, 20, 30)' }),
    ],
  ],
})
