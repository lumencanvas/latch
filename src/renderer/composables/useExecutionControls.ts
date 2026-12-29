/**
 * Play and Stop for whatever plays the flow here: the page's engine (App, the player), or the computer a
 * phone plays (`remote/RemoteApp.vue`). Whoever has it gives it; anything below takes it.
 */
import { inject, provide } from 'vue'

export interface ExecutionControls {
  start: () => unknown
  stop: () => unknown
  /** Play, or pause what plays. A phone's page has no pause. */
  toggle?: () => unknown
}

const KEY = 'executionControls'
export const provideExecutionControls = (controls: ExecutionControls): void => provide(KEY, controls)
export const useExecutionControls = (): ExecutionControls | null => inject<ExecutionControls | null>(KEY, null)
