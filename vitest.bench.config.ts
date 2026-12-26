import { mergeConfig } from 'vitest/config'
import base from './vitest.config'

// `npm run bench`: the frame timings, on their own (never beside the suite, which would slow them).
const config = mergeConfig(base, {})
config.test!.include = ['tests/bench/**/*.test.ts']
export default config
