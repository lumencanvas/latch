/**
 * What a component draws while the flow runs: `draw` every frame, from the flow's start (or the component's, if it
 * runs already) until it stops or the component goes.
 *
 * The next frame is booked before this one is drawn, so a frame that fails is an error in the console and not
 * the end of the picture. Call it after the component's own `onMounted`, which gets the canvas ready.
 */
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRuntimeStore } from '@/stores/runtime'

export interface RunningFramesOptions {
  /** Mounted while nothing plays: what shows until the flow starts. */
  idle?: () => void
  /** The flow stopped. Without it, the last frame stays. */
  stopped?: () => void
}

export function useRunningFrames(draw: () => void, { idle, stopped }: RunningFramesOptions = {}): void {
  const runtime = useRuntimeStore()
  let booked: number | null = null

  const frame = () => {
    booked = requestAnimationFrame(frame)
    draw()
  }
  const start = () => { if (booked === null) frame() }
  const stop = () => {
    if (booked !== null) cancelAnimationFrame(booked)
    booked = null
  }

  onMounted(() => (runtime.isRunning ? start() : idle?.()))
  onBeforeUnmount(stop)
  watch(() => runtime.isRunning, (running) => {
    if (running) return start()
    stop()
    stopped?.()
  })
}
