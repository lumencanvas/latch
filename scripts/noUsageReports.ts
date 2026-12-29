/**
 * MediaPipe Tasks reports how it's used to Google once a minute, and has no setting to turn that off
 * (its README: "Privacy Notice"). LATCH asks nobody for that, so its reports go nowhere: to an empty
 * `data:` address, in place of Google's. What it's given to look at never left the computer anyway.
 *
 * Its scripts must stay out of Vite's pre-bundling (`REPORTING`), which plugins don't see.
 */
import type { Plugin } from 'vite'

export const REPORTING = ['@mediapipe/tasks-vision', '@mediapipe/tasks-audio']

const SCRIPT = /@mediapipe\/tasks-\w+\/\w+_bundle\.mjs(\?|$)/
const ADDRESS = 'https://odml.pa.googleapis.com/v1/log'

export function withoutReports(code: string, id: string): string {
  const parts = code.split(ADDRESS)
  // A new version may report elsewhere: look before it ships.
  if (parts.length !== 2) throw new Error(`${id} no longer names ${ADDRESS} once: see where it sends its usage reports now`)
  return parts.join('data:,')
}

export const noUsageReports = (): Plugin => ({
  name: 'latch:no-usage-reports',
  transform: (code, id) => (SCRIPT.test(id) ? { code: withoutReports(code, id), map: null } : undefined),
})
