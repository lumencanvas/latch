/**
 * A frame clock for a hidden page (node parity plan, E10). Animation frames stop when the page
 * is hidden, and main-thread timers are throttled to once a second or less, but a dedicated
 * worker's timer keeps its rate, so a tiny blob worker posts the ticks. Falls back to
 * setInterval where workers aren't available (tests, odd embeds).
 */
export type TickerFactory = (hz: number, onTick: () => void) => () => void

export const startHiddenTicker: TickerFactory = (hz, onTick) => {
  const ms = Math.max(1, Math.round(1000 / hz))
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function') {
    try {
      const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }))
      const worker = new Worker(url)
      worker.onmessage = () => onTick()
      return () => {
        worker.terminate()
        URL.revokeObjectURL(url)
      }
    } catch {
      // fall through to a main-thread timer
    }
  }
  const id = setInterval(onTick, ms)
  return () => clearInterval(id)
}
