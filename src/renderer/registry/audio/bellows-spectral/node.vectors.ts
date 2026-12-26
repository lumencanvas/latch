/** This node's scenarios for the vector grid: the stories every bellows effect node shares. */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { fxStories } from '../bellows-fx/fxVectors'

export default defineVectors({ net: fxStories(['pitchshift', 'freeze', 'blur', 'robot', 'whisper', 'denoise'], ['semitones']) })
