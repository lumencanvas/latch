import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { rapier } from '@latch/engine-ts/shared/3d/physics'

/**
 * Natively Rapier is linked, there from the first frame; the recorders load it first so the app's
 * runs are past "Loading physics…" too. The world with its bodies is checked by native/flows'
 * physics-*.latch and the gallery's Drop and Bounce.
 */
export default defineVectors({ prepare: () => rapier.load() })
