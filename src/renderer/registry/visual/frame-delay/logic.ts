/**
 * Frame Delay's arithmetic (node parity plan, 1.1), kept pure for tests: how many frames fit the
 * memory budget at a resolution, and which ring slot to write and read each frame.
 */

/** GPU memory the delay ring may use: 1080p RGBA8 is ~8.3 MB a frame. */
export const DELAY_MEMORY_BUDGET = 256 * 1024 * 1024

export type DelayResolution = 'full' | 'half' | 'quarter'

export function scaledSize(w: number, h: number, res: DelayResolution): { w: number; h: number } {
  const f = res === 'full' ? 1 : res === 'half' ? 0.5 : 0.25
  return { w: Math.max(1, Math.round(w * f)), h: Math.max(1, Math.round(h * f)) }
}

/** The longest delay that fits the budget at w × h (the ring holds one more slot than the delay). */
export function maxDelayFrames(w: number, h: number, budget = DELAY_MEMORY_BUDGET): number {
  const perFrame = Math.max(1, w * h * 4)
  return Math.max(1, Math.floor(budget / perFrame) - 1)
}

/**
 * Ring positions for the frame being written, after `written` earlier frames: write into
 * `write`, show `read`. Until the ring has filled, the delay grows from 0 up to `frames`.
 */
export function ringStep(written: number, frames: number): { slots: number; write: number; read: number; delay: number } {
  const slots = frames + 1
  const delay = Math.min(frames, written)
  return { slots, write: written % slots, read: (written - delay) % slots, delay }
}
